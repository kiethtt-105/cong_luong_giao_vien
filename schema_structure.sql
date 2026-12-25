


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


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "postgres";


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

  -- mã xác thực còn sót của mã mới (tài khoản cũ đã xóa) sẽ gây trùng khóa, dọn trước
  delete from email_codes where user_id = p_new;

  -- 2) chuyển dữ liệu con sang mã mới (bảng nào chưa tạo thì bỏ qua)
  foreach t in array array['profiles','shifts','mfa_credentials','login_fail','mfa_fail','user_sessions','feedback','email_codes'] loop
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


CREATE OR REPLACE FUNCTION "public"."shift_log_write"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  n jsonb := to_jsonb(new);
  o jsonb;
  act text;
  ch jsonb := '[]'::jsonb;
  k text[];
begin
  if tg_op = 'INSERT' then
    act := 'Thêm';
  else
    o := to_jsonb(old);
    if o->>'user_id' is distinct from n->>'user_id' then  -- đổi mã giáo viên: chuyển lịch sử theo
      update public.shift_log set user_id = n->>'user_id' where user_id = o->>'user_id' and shift_id = n->>'id';
    end if;
    if o->>'deleted_at' is null and n->>'deleted_at' is not null then act := 'Xóa';
    elsif o->>'deleted_at' is not null and n->>'deleted_at' is null then act := 'Khôi phục';
    else
      foreach k slice 1 in array array[['date','Ngày'],['start_time','Bắt đầu'],['end_time','Kết thúc'],['type','Loại'],['bu','Cơ sở'],['class_code','Mã lớp'],['students','Số HV'],['note','Ghi chú'],['link','Link LMS'],['cancel','Cancel']] loop
        if coalesce(o->>k[1], '') <> coalesce(n->>k[1], '') then
          ch := ch || jsonb_build_array(jsonb_build_array(k[2], coalesce(o->>k[1], ''), coalesce(n->>k[1], '')));
        end if;
      end loop;
      if jsonb_array_length(ch) > 0 then act := 'Sửa';
      elsif o->>'checked' is distinct from n->>'checked' then act := case when n->>'checked' = 'true' then 'Check' else 'Bỏ check' end;
      else return new;
      end if;
    end if;
  end if;
  insert into public.shift_log (user_id, action, shift_id, info)
  values (n->>'user_id', act, n->>'id', jsonb_build_object('d', n->>'date', 's', n->>'start_time', 'c', coalesce(nullif(n->>'class_code', ''), n->>'type'), 'ch', ch));
  return new;
exception when others then
  raise warning 'shift_log: %', sqlerrm;  -- lỗi ghi log không được làm hỏng việc lưu ca
  return new;
end $$;


ALTER FUNCTION "public"."shift_log_write"() OWNER TO "postgres";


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
    "email" "text",
    "email_verified_at" timestamp with time zone,
    "mail_off" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "welcome_sent_at" timestamp with time zone,
    CONSTRAINT "accounts_email_check" CHECK ((("email" IS NULL) OR (("email" = "lower"("email")) AND ("length"("email") <= 254) AND ("email" ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::"text")))),
    CONSTRAINT "accounts_hash_check" CHECK (("hash" ~ '^scrypt\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$'::"text")),
    CONSTRAINT "accounts_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'admin'::"text"]))),
    CONSTRAINT "accounts_status_check" CHECK (("status" = ANY (ARRAY['ACTIVE'::"text", 'DISABLED'::"text"]))),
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


CREATE TABLE IF NOT EXISTS "public"."email_codes" (
    "user_id" "text" NOT NULL,
    "purpose" "text" NOT NULL,
    "email" "text" NOT NULL,
    "code_hash" "text" NOT NULL,
    "data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    CONSTRAINT "email_codes_purpose_check" CHECK (("purpose" = ANY (ARRAY['register'::"text", 'reset'::"text", 'mfa'::"text", 'email'::"text"])))
);


ALTER TABLE "public"."email_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feedback" (
    "id" bigint NOT NULL,
    "user_id" "text" NOT NULL,
    "kind" "text" DEFAULT 'gop_y'::"text" NOT NULL,
    "stars" smallint,
    "content" "text" NOT NULL,
    "status" "text" DEFAULT 'new'::"text" NOT NULL,
    "snap" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "admin_note" "text" DEFAULT ''::"text" NOT NULL,
    "handled_by" "text",
    "handled_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "feedback_admin_note_check" CHECK (("char_length"("admin_note") <= 1000)),
    CONSTRAINT "feedback_content_check" CHECK ((("char_length"("content") >= 1) AND ("char_length"("content") <= 2000))),
    CONSTRAINT "feedback_kind_check" CHECK (("kind" = ANY (ARRAY['gop_y'::"text", 'de_xuat'::"text", 'bao_loi'::"text"]))),
    CONSTRAINT "feedback_stars_check" CHECK ((("stars" >= 1) AND ("stars" <= 5))),
    CONSTRAINT "feedback_status_check" CHECK (("status" = ANY (ARRAY['new'::"text", 'read'::"text", 'done'::"text"])))
);


ALTER TABLE "public"."feedback" OWNER TO "postgres";


ALTER TABLE "public"."feedback" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."feedback_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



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


CREATE TABLE IF NOT EXISTS "public"."shift_log" (
    "id" bigint NOT NULL,
    "at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "user_id" "text" NOT NULL,
    "action" "text" NOT NULL,
    "shift_id" "text" NOT NULL,
    "info" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."shift_log" OWNER TO "postgres";


ALTER TABLE "public"."shift_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."shift_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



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
    CONSTRAINT "shifts_end_time_check" CHECK ((("end_time" = ''::"text") OR ("end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::"text"))),
    CONSTRAINT "shifts_id_check" CHECK (("id" ~ '^[A-Za-z0-9_-]{1,40}$'::"text")),
    CONSTRAINT "shifts_pct_check" CHECK ((("pct" IS NULL) OR (("pct" >= (0)::numeric) AND ("pct" <= (100)::numeric)))),
    CONSTRAINT "shifts_salary_check" CHECK (("salary" >= (0)::numeric)),
    CONSTRAINT "shifts_start_time_check" CHECK ((("start_time" = ''::"text") OR ("start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::"text"))),
    CONSTRAINT "shifts_students_check" CHECK ((("students" >= 0) AND ("students" <= 50))),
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
    ADD CONSTRAINT "accounts_email_key" UNIQUE ("email") DEFERRABLE INITIALLY DEFERRED;



ALTER TABLE ONLY "public"."accounts"
    ADD CONSTRAINT "accounts_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."admin_log"
    ADD CONSTRAINT "admin_log_pkey" PRIMARY KEY ("id");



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



ALTER TABLE ONLY "public"."email_codes"
    ADD CONSTRAINT "email_codes_pkey" PRIMARY KEY ("user_id", "purpose");



ALTER TABLE ONLY "public"."feedback"
    ADD CONSTRAINT "feedback_pkey" PRIMARY KEY ("id");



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



ALTER TABLE ONLY "public"."shift_log"
    ADD CONSTRAINT "shift_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_sessions"
    ADD CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("sid");



ALTER TABLE ONLY "public"."visit_log"
    ADD CONSTRAINT "visit_log_pkey" PRIMARY KEY ("id");



CREATE INDEX "admin_log_at_idx" ON "public"."admin_log" USING "btree" ("at" DESC);



CREATE INDEX "feedback_created_idx" ON "public"."feedback" USING "btree" ("created_at" DESC);



CREATE INDEX "feedback_status_idx" ON "public"."feedback" USING "btree" ("status", "created_at" DESC);



CREATE INDEX "feedback_user_idx" ON "public"."feedback" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "mfa_credentials_user_idx" ON "public"."mfa_credentials" USING "btree" ("user_id", "created_at");



CREATE INDEX "shift_log_user_at" ON "public"."shift_log" USING "btree" ("user_id", "at" DESC);



CREATE UNIQUE INDEX "shifts_dup" ON "public"."shifts" USING "btree" ("user_id", "date", "upper"("btrim"("type")), "upper"("btrim"("bu")), "upper"("btrim"("shift")), "start_time", "end_time", "upper"("btrim"("class_code")), "cancel") WHERE ("deleted_at" IS NULL);



CREATE INDEX "shifts_trash" ON "public"."shifts" USING "btree" ("deleted_at") WHERE ("deleted_at" IS NOT NULL);



CREATE INDEX "shifts_user_date" ON "public"."shifts" USING "btree" ("user_id", "date") WHERE ("deleted_at" IS NULL);



CREATE INDEX "shifts_user_trash_idx" ON "public"."shifts" USING "btree" ("user_id", "deleted_at") WHERE ("deleted_at" IS NOT NULL);



CREATE INDEX "user_sessions_exp_idx" ON "public"."user_sessions" USING "btree" ("expires_at");



CREATE INDEX "user_sessions_user_idx" ON "public"."user_sessions" USING "btree" ("user_id", "last_seen_at" DESC);



CREATE INDEX "visit_log_at_idx" ON "public"."visit_log" USING "btree" ("at" DESC);



CREATE OR REPLACE TRIGGER "accounts_touch" BEFORE UPDATE ON "public"."accounts" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "app_settings_touch" BEFORE UPDATE ON "public"."app_settings" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "profiles_touch" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "shift_log_trg" AFTER INSERT OR UPDATE ON "public"."shifts" FOR EACH ROW EXECUTE FUNCTION "public"."shift_log_write"();



CREATE OR REPLACE TRIGGER "shifts_touch" BEFORE UPDATE ON "public"."shifts" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



ALTER TABLE ONLY "public"."feedback"
    ADD CONSTRAINT "feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."accounts"("user_id") ON UPDATE CASCADE ON DELETE CASCADE;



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


ALTER TABLE "public"."app_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_bus" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_rank_versions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_ranks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_shifts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."catalog_types" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."email_codes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."feedback" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."login_fail" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_credentials" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_fail" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_recovery" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mfa_totp" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shift_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shifts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_sessions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."visit_log" ENABLE ROW LEVEL SECURITY;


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



GRANT ALL ON FUNCTION "public"."shift_log_write"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."touch_updated_at"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "service_role";



GRANT ALL ON TABLE "public"."accounts" TO "service_role";



GRANT ALL ON TABLE "public"."admin_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."admin_log_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."app_settings" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_bus" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_rank_versions" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_ranks" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_shifts" TO "service_role";



GRANT ALL ON TABLE "public"."catalog_types" TO "service_role";



GRANT ALL ON TABLE "public"."email_codes" TO "service_role";



GRANT ALL ON TABLE "public"."feedback" TO "service_role";



GRANT ALL ON SEQUENCE "public"."feedback_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."login_fail" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_credentials" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_fail" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_recovery" TO "service_role";



GRANT ALL ON TABLE "public"."mfa_totp" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."shift_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."shift_log_id_seq" TO "service_role";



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




