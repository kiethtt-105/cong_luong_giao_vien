


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;




ALTER SCHEMA "public" OWNER TO "postgres";


CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."change_user_code"("p_old" "text", "p_new" "text", "p_totp" "text", "p_rec" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare t text;
begin
  if p_old = p_new then raise exception 'same'; end if;

  -- 1) tạo dòng tài khoản mã mới, chép nguyên các cột còn lại
  --    (trùng mã -> lỗi 23505, backend trả "Mã giáo viên đã được sử dụng")
  insert into accounts
    select (jsonb_populate_record(null::accounts, to_jsonb(a) || jsonb_build_object('user_id', p_new))).*
    from accounts a where a.user_id = p_old;
  if not found then raise exception 'no account'; end if;

  -- 2) chuyển dữ liệu con sang mã mới (bảng nào chưa tạo thì bỏ qua)
  foreach t in array array['profiles','shifts','mfa_credentials','login_fail','mfa_fail','user_sessions'] loop
    if to_regclass('public.' || t) is not null then
      execute format('update %I set user_id = $1 where user_id = $2', t) using p_new, p_old;
    end if;
  end loop;

  -- 3) 2 lớp: TOTP dùng bản mã hóa lại; mã dự phòng đổi hash + bản mã hóa theo mã mới
  update mfa_totp set user_id = p_new, secret_enc = coalesce(p_totp, secret_enc) where user_id = p_old;

  delete from mfa_recovery r where r.user_id = p_old
    and not exists (select 1 from jsonb_array_elements(coalesce(p_rec, '[]'::jsonb)) e where e->>'old_hash' = r.code_hash);
  update mfa_recovery r set user_id = p_new, code_hash = e->>'new_hash', code_enc = e->>'new_enc'
    from jsonb_array_elements(coalesce(p_rec, '[]'::jsonb)) e
    where r.user_id = p_old and e->>'old_hash' = r.code_hash;

  -- 4) xóa tài khoản cũ (lúc này không còn dòng con nào trỏ vào)
  delete from accounts where user_id = p_old;
end $_$;


ALTER FUNCTION "public"."change_user_code"("p_old" "text", "p_new" "text", "p_totp" "text", "p_rec" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."login_fail_hit"("p_uid" "text", "p_win_sec" integer) RETURNS "void"
    LANGUAGE "sql"
    AS $$
  insert into login_fail(user_id, n, first_at) values (p_uid, 1, now())
  on conflict (user_id) do update set
    n        = case when now() - login_fail.first_at >= make_interval(secs => p_win_sec) then 1 else login_fail.n + 1 end,
    first_at = case when now() - login_fail.first_at >= make_interval(secs => p_win_sec) then now() else login_fail.first_at end;
$$;


ALTER FUNCTION "public"."login_fail_hit"("p_uid" "text", "p_win_sec" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mfa_fail_hit"("p_uid" "text", "p_win_sec" integer) RETURNS "void"
    LANGUAGE "sql"
    AS $$
  insert into mfa_fail(user_id, n, first_at) values (p_uid, 1, now())
  on conflict (user_id) do update set
    n        = case when now() - mfa_fail.first_at >= make_interval(secs => p_win_sec) then 1 else mfa_fail.n + 1 end,
    first_at = case when now() - mfa_fail.first_at >= make_interval(secs => p_win_sec) then now() else mfa_fail.first_at end;
$$;


ALTER FUNCTION "public"."mfa_fail_hit"("p_uid" "text", "p_win_sec" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."touch_updated"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin new.updated_at = now(); return new; end $$;


ALTER FUNCTION "public"."touch_updated"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."touch_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin new.updated_at := clock_timestamp(); return new; end $$;


ALTER FUNCTION "public"."touch_updated_at"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."accounts" (
    "user_id" "text" NOT NULL,
    "hash" "text" NOT NULL,
    "role" "text" DEFAULT 'user'::"text" NOT NULL,
    "status" "text" DEFAULT 'ACTIVE'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone,
    "deleted_at" timestamp with time zone,
    "sessions_valid_after" timestamp with time zone,
    "sessions_keep_sid" "text",
    CONSTRAINT "accounts_hash_check" CHECK (("hash" ~ '^scrypt\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$'::"text")),
    CONSTRAINT "accounts_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'admin'::"text"]))),
    CONSTRAINT "accounts_role_chk" CHECK (("role" = ANY (ARRAY['user'::"text", 'admin'::"text"]))),
    CONSTRAINT "accounts_status_check" CHECK (("status" = ANY (ARRAY['ACTIVE'::"text", 'DISABLED'::"text"]))),
    CONSTRAINT "accounts_status_chk" CHECK (("status" = ANY (ARRAY['ACTIVE'::"text", 'DISABLED'::"text"]))),
    CONSTRAINT "accounts_user_id_check" CHECK (("user_id" ~ '^[a-z0-9._-]{3,30}$'::"text"))
);


ALTER TABLE "public"."accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_log" (
    "id" bigint NOT NULL,
    "at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "actor" "text" NOT NULL,
    "action" "text" NOT NULL,
    "target" "text" DEFAULT ''::"text" NOT NULL,
    "detail" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."admin_log" OWNER TO "postgres";


ALTER TABLE "public"."admin_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."admin_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."adminsys" (
    "id" bigint NOT NULL,
    "sheet" "text" NOT NULL,
    "row_no" integer NOT NULL,
    "data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."adminsys" OWNER TO "postgres";


ALTER TABLE "public"."adminsys" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."adminsys_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."app_settings" (
    "key" "text" NOT NULL,
    "value" "text" DEFAULT ''::"text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."app_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."catalog_bus" (
    "bu" "text" NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "lane" "text" DEFAULT ''::"text" NOT NULL,
    "sort" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."catalog_bus" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."catalog_rank_versions" (
    "effective_from" "date" NOT NULL,
    "ranks" "jsonb" NOT NULL,
    "note" "text" DEFAULT ''::"text" NOT NULL,
    "created_by" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."catalog_rank_versions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."catalog_ranks" (
    "rank" "text" NOT NULL,
    "type" "text" NOT NULL,
    "rate" numeric NOT NULL,
    "use_pct" boolean DEFAULT false NOT NULL,
    "flat" boolean DEFAULT false NOT NULL,
    CONSTRAINT "catalog_ranks_rate_check" CHECK (("rate" >= (0)::numeric))
);


ALTER TABLE "public"."catalog_ranks" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."catalog_shifts" (
    "shift" "text" NOT NULL,
    "time" "text" DEFAULT ''::"text" NOT NULL,
    "hours" numeric,
    "sort" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."catalog_shifts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."catalog_types" (
    "type" "text" NOT NULL,
    "need_link" boolean DEFAULT false NOT NULL,
    "need_students" boolean DEFAULT false NOT NULL,
    "need_class" boolean DEFAULT false NOT NULL,
    "sort" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."catalog_types" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."login_fail" (
    "user_id" "text" NOT NULL,
    "n" integer DEFAULT 0 NOT NULL,
    "first_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."login_fail" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mfa_credentials" (
    "credential_id" "text" NOT NULL,
    "user_id" "text" NOT NULL,
    "public_key" "jsonb" NOT NULL,
    "alg" integer NOT NULL,
    "counter" bigint DEFAULT 0 NOT NULL,
    "transports" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "name" "text" DEFAULT 'Khóa bảo mật'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_used_at" timestamp with time zone
);


ALTER TABLE "public"."mfa_credentials" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mfa_fail" (
    "user_id" "text" NOT NULL,
    "n" integer DEFAULT 0 NOT NULL,
    "first_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."mfa_fail" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mfa_recovery" (
    "user_id" "text" NOT NULL,
    "code_hash" "text" NOT NULL,
    "used_at" timestamp with time zone,
    "code_enc" "text"
);


ALTER TABLE "public"."mfa_recovery" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mfa_totp" (
    "user_id" "text" NOT NULL,
    "secret_enc" "text" NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "last_step" bigint DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "confirmed_at" timestamp with time zone
);


ALTER TABLE "public"."mfa_totp" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "user_id" "text" NOT NULL,
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "hotkeys" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shifts" (
    "id" "text" NOT NULL,
    "user_id" "text" NOT NULL,
    "date" "date" NOT NULL,
    "type" "text" DEFAULT ''::"text" NOT NULL,
    "bu" "text" DEFAULT ''::"text" NOT NULL,
    "shift" "text" DEFAULT ''::"text" NOT NULL,
    "start_time" "text" DEFAULT ''::"text" NOT NULL,
    "end_time" "text" DEFAULT ''::"text" NOT NULL,
    "salary" numeric DEFAULT 0 NOT NULL,
    "link" "text" DEFAULT ''::"text" NOT NULL,
    "pct" numeric,
    "note" "text" DEFAULT ''::"text" NOT NULL,
    "class_code" "text" DEFAULT ''::"text" NOT NULL,
    "students" integer DEFAULT 0 NOT NULL,
    "checkouts" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "cancel" boolean DEFAULT false NOT NULL,
    "checked" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "shifts_checkouts_chk" CHECK (("jsonb_typeof"("checkouts") = 'array'::"text")),
    CONSTRAINT "shifts_end_fmt_chk" CHECK ((("end_time" = ''::"text") OR ("end_time" ~ '^\d{2}:\d{2}$'::"text"))),
    CONSTRAINT "shifts_end_time_check" CHECK ((("end_time" = ''::"text") OR ("end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::"text"))),
    CONSTRAINT "shifts_id_check" CHECK (("id" ~ '^[A-Za-z0-9_-]{1,40}$'::"text")),
    CONSTRAINT "shifts_pct_check" CHECK ((("pct" IS NULL) OR (("pct" >= (0)::numeric) AND ("pct" <= (100)::numeric)))),
    CONSTRAINT "shifts_pct_chk" CHECK ((("pct" IS NULL) OR (("pct" >= (0)::numeric) AND ("pct" <= (100)::numeric)))),
    CONSTRAINT "shifts_salary_check" CHECK (("salary" >= (0)::numeric)),
    CONSTRAINT "shifts_salary_chk" CHECK (("salary" >= (0)::numeric)),
    CONSTRAINT "shifts_start_fmt_chk" CHECK ((("start_time" = ''::"text") OR ("start_time" ~ '^\d{2}:\d{2}$'::"text"))),
    CONSTRAINT "shifts_start_time_check" CHECK ((("start_time" = ''::"text") OR ("start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::"text"))),
    CONSTRAINT "shifts_students_check" CHECK ((("students" >= 0) AND ("students" <= 50))),
    CONSTRAINT "shifts_students_chk" CHECK ((("students" >= 0) AND ("students" <= 50))),
    CONSTRAINT "shifts_time_ord_chk" CHECK ((("start_time" = ''::"text") OR ("end_time" = ''::"text") OR ("start_time" < "end_time")))
);


ALTER TABLE "public"."shifts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_sessions" (
    "sid" "text" NOT NULL,
    "user_id" "text" NOT NULL,
    "ua" "text" DEFAULT ''::"text" NOT NULL,
    "geo" "text" DEFAULT ''::"text" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone
);


ALTER TABLE "public"."user_sessions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."visit_log" (
    "id" bigint NOT NULL,
    "at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "user_id" "text" NOT NULL,
    "result" "text" DEFAULT ''::"text" NOT NULL,
    "geo" "text" DEFAULT ''::"text" NOT NULL,
    "ua" "text" DEFAULT ''::"text" NOT NULL
);


ALTER TABLE "public"."visit_log" OWNER TO "postgres";


ALTER TABLE "public"."visit_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."visit_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



ALTER TABLE ONLY "public"."accounts"
    ADD CONSTRAINT "accounts_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."admin_log"
    ADD CONSTRAINT "admin_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."adminsys"
    ADD CONSTRAINT "adminsys_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."adminsys"
    ADD CONSTRAINT "adminsys_sheet_row_no_key" UNIQUE ("sheet", "row_no");



ALTER TABLE ONLY "public"."app_settings"
    ADD CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key");



ALTER TABLE ONLY "public"."catalog_bus"
    ADD CONSTRAINT "catalog_bus_pkey" PRIMARY KEY ("bu");



ALTER TABLE ONLY "public"."catalog_rank_versions"
    ADD CONSTRAINT "catalog_rank_versions_pkey" PRIMARY KEY ("effective_from");



ALTER TABLE ONLY "public"."catalog_ranks"
    ADD CONSTRAINT "catalog_ranks_pkey" PRIMARY KEY ("rank", "type");



ALTER TABLE ONLY "public"."catalog_shifts"
    ADD CONSTRAINT "catalog_shifts_pkey" PRIMARY KEY ("shift");



ALTER TABLE ONLY "public"."catalog_types"
    ADD CONSTRAINT "catalog_types_pkey" PRIMARY KEY ("type");



ALTER TABLE ONLY "public"."login_fail"
    ADD CONSTRAINT "login_fail_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."mfa_credentials"
    ADD CONSTRAINT "mfa_credentials_pkey" PRIMARY KEY ("credential_id");



ALTER TABLE ONLY "public"."mfa_fail"
    ADD CONSTRAINT "mfa_fail_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."mfa_recovery"
    ADD CONSTRAINT "mfa_recovery_pkey" PRIMARY KEY ("user_id", "code_hash");



ALTER TABLE ONLY "public"."mfa_totp"
    ADD CONSTRAINT "mfa_totp_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_sessions"
    ADD CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("sid");



ALTER TABLE ONLY "public"."visit_log"
    ADD CONSTRAINT "visit_log_pkey" PRIMARY KEY ("id");



CREATE INDEX "admin_log_at_idx" ON "public"."admin_log" USING "btree" ("at" DESC);



CREATE INDEX "adminsys_data_gin" ON "public"."adminsys" USING "gin" ("data");



CREATE INDEX "adminsys_sheet_idx" ON "public"."adminsys" USING "btree" ("sheet");



CREATE INDEX "mfa_credentials_user" ON "public"."mfa_credentials" USING "btree" ("user_id");



CREATE INDEX "mfa_credentials_user_idx" ON "public"."mfa_credentials" USING "btree" ("user_id", "created_at");



CREATE UNIQUE INDEX "shifts_dup" ON "public"."shifts" USING "btree" ("user_id", "date", "upper"("btrim"("type")), "upper"("btrim"("bu")), "upper"("btrim"("shift")), "start_time", "end_time", "upper"("btrim"("class_code")), "cancel") WHERE ("deleted_at" IS NULL);



CREATE UNIQUE INDEX "shifts_live_dup_idx" ON "public"."shifts" USING "btree" ("user_id", "date", "upper"("type"), "upper"("bu"), "upper"("shift"), "start_time", "end_time", "upper"("class_code"), "cancel") WHERE ("deleted_at" IS NULL);



CREATE INDEX "shifts_trash" ON "public"."shifts" USING "btree" ("deleted_at") WHERE ("deleted_at" IS NOT NULL);



CREATE INDEX "shifts_trash_purge_idx" ON "public"."shifts" USING "btree" ("deleted_at") WHERE ("deleted_at" IS NOT NULL);



CREATE INDEX "shifts_user_date" ON "public"."shifts" USING "btree" ("user_id", "date") WHERE ("deleted_at" IS NULL);



CREATE INDEX "shifts_user_date_idx" ON "public"."shifts" USING "btree" ("user_id", "date") WHERE ("deleted_at" IS NULL);



CREATE INDEX "shifts_user_trash_idx" ON "public"."shifts" USING "btree" ("user_id", "deleted_at") WHERE ("deleted_at" IS NOT NULL);



CREATE INDEX "user_sessions_exp_idx" ON "public"."user_sessions" USING "btree" ("expires_at");



CREATE INDEX "user_sessions_user_idx" ON "public"."user_sessions" USING "btree" ("user_id", "last_seen_at" DESC);



CREATE INDEX "visit_log_at_idx" ON "public"."visit_log" USING "btree" ("at" DESC);



CREATE OR REPLACE TRIGGER "accounts_touch" BEFORE UPDATE ON "public"."accounts" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "adminsys_touch" BEFORE UPDATE ON "public"."adminsys" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated"();



CREATE OR REPLACE TRIGGER "app_settings_touch" BEFORE UPDATE ON "public"."app_settings" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "profiles_touch" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "shifts_touch" BEFORE UPDATE ON "public"."shifts" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



ALTER TABLE ONLY "public"."mfa_credentials"
    ADD CONSTRAINT "mfa_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mfa_fail"
    ADD CONSTRAINT "mfa_fail_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mfa_recovery"
    ADD CONSTRAINT "mfa_recovery_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mfa_totp"
    ADD CONSTRAINT "mfa_totp_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON DELETE CASCADE;



ALTER TABLE "public"."accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."admin_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."adminsys" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."app_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_bus" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_rank_versions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_ranks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_shifts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_types" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."login_fail" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_credentials" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_fail" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_recovery" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_totp" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shifts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_sessions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."visit_log" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


REVOKE USAGE ON SCHEMA "public" FROM PUBLIC;
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT ALL ON SCHEMA "public" TO "service_role";






















































































































































REVOKE ALL ON FUNCTION "public"."change_user_code"("p_old" "text", "p_new" "text", "p_totp" "text", "p_rec" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."change_user_code"("p_old" "text", "p_new" "text", "p_totp" "text", "p_rec" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."login_fail_hit"("p_uid" "text", "p_win_sec" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."login_fail_hit"("p_uid" "text", "p_win_sec" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."mfa_fail_hit"("p_uid" "text", "p_win_sec" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mfa_fail_hit"("p_uid" "text", "p_win_sec" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."touch_updated"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."touch_updated"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."touch_updated_at"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "service_role";


















GRANT ALL ON TABLE "public"."accounts" TO "service_role";



GRANT ALL ON TABLE "public"."admin_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."admin_log_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."adminsys" TO "service_role";



GRANT ALL ON SEQUENCE "public"."adminsys_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."app_settings" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_bus" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_rank_versions" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_ranks" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_shifts" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_types" TO "service_role";



GRANT ALL ON TABLE "public"."login_fail" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_credentials" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_fail" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_recovery" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_totp" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."shifts" TO "service_role";



GRANT ALL ON TABLE "public"."user_sessions" TO "service_role";



GRANT ALL ON TABLE "public"."visit_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."visit_log_id_seq" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";




























