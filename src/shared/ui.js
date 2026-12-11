/* ui.js · giao diện gán cứng trong code, áp dụng chung cho mọi người dùng (không còn tùy chỉnh theo từng người).
   Muốn đổi: sửa khối GV_FIXED bên dưới rồi deploy lại. Nạp đồng bộ trong <head>. */
var GV_FIXED = {
  theme: "auto",       // "auto" (theo máy) | "light" | "dark"
  fontSize: 100,       // 90 | 100 | 115 | 130 (%)
  font: "default",     // "default" (Lexend) | "system" | "be" (Be Vietnam Pro) | "serif"
  accent: "red",       // "red" | "blue" | "teal" | "violet"
  density: "normal",   // "normal" | "compact" | "roomy"
  hideSalary: false,   // (không còn dùng) lương chỉ ẩn/hiện khi bấm nút mắt hoặc phím S
  lockMin: 0           // khóa khi quay lại sau N phút: 0 (tắt) | 1 | 5 | 15
};
if (GV_FIXED.theme === "dark" || GV_FIXED.theme === "light") document.documentElement.setAttribute("data-theme", GV_FIXED.theme);
window.GVUI=(function(){
  var SANS=",system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
  var A=["red","blue","teal","violet"];
  var S=[[90,"Nhỏ"],[100,"Vừa"],[115,"Lớn"],[130,"Rất lớn"]];
  var F=[["default","Mặc định","'Lexend'"+SANS,""],["system","Hệ thống","'Segoe UI'"+SANS,""],["be","Dễ đọc","'Be Vietnam Pro'"+SANS,"Be+Vietnam+Pro:wght@400;500;600;700;800"],["serif","Serif","'Noto Serif',Georgia,serif","Noto+Serif:wght@400;500;600;700;800"]];
  // Giá trị gán cứng: các khóa này không đọc từ localStorage nữa
  var FIXED={gv_fs:String(GV_FIXED.fontSize),gv_ff:GV_FIXED.font,gv_ac:GV_FIXED.accent,gv_dens:GV_FIXED.density,gv_hide:GV_FIXED.hideSalary?"1":"0",gv_lock:String(GV_FIXED.lockMin)};
  function get(k){
    if(Object.prototype.hasOwnProperty.call(FIXED,k))return FIXED[k];
    try{return localStorage.getItem(k)}catch(e){return null}
  }
  function apply(){
    var r=document.documentElement,s=parseInt(get("gv_fs"),10),id=get("gv_ff"),f=F.filter(function(x){return x[0]===id})[0]||F[0];
    if(!S.some(function(x){return x[0]===s}))s=100;
    if(s===100)r.style.removeProperty("--fs");else r.style.setProperty("--fs",String(s/100));
    var a=get("gv_ac"),d=get("gv_dens");
    if(A.indexOf(a)>0)r.setAttribute("data-accent",a);else r.removeAttribute("data-accent");
    if(d==="compact"||d==="roomy")r.setAttribute("data-dens",d);else r.removeAttribute("data-dens");
    if(f===F[0])r.style.removeProperty("--ff");else r.style.setProperty("--ff",f[2]);
    if(f[3]&&!document.getElementById("gvf-"+f[0])){var l=document.createElement("link");l.id="gvf-"+f[0];l.rel="stylesheet";l.href="https://fonts.googleapis.com/css2?family="+f[3]+"&display=swap";document.head.appendChild(l)}
  }
  apply();
  return {S:S,F:F,A:A,get:get,apply:apply};
})();