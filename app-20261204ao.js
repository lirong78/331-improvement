(function () {
  "use strict";

  var MAX_PHOTOS = 4;
  var keyResolver = null;
  var state = {
    projectTypes: [],
    branches: [],
    months: [],
    weeks: [],
    rankMode: "week",
    rankMonth: "",
    rankWeek: "",
    rankBranch: "",
    selectedMonths: [],
    filterPromoter: "",
    entries: [],
    photos: { before: [], after: [] },
    bulkRows: [],
    photoEdit: { entry: null, before: [], after: [] },
    photoKey: "",
    photoPublic: false,
    projectNameManual: false,
    pickTarget: null,
    scoreEntryId: null,
    scorePoints: 0,
    session: { active: false, remaining: 0, expiresAt: null },
    sessionTimer: null,
    sessionShownActive: null,
    adminWeek: "",
    adminEntries: [],
    editEntry: null,
    scoredEntryIds: {},
    detailKey: "",
    detailBranchId: null,
    detailWeek: "",
    detailTimer: null,
    adminRole: "",
    adminBranchId: null,
    adminBranchName: "",
    adminKey: sessionStorage.getItem("improvement_admin_key") || ""
  };

  // ---------------------------------------------------------------- utils
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  // 兼容子路径部署（如 /sz331/）：把 /uploads/xxx 转为相对路径
  function mediaUrl(u) {
    return String(u == null ? "" : u).replace(/^\/+/, "");
  }

  function monthStr(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
  }

  // 本机常用名字（评分/提报共用，仅存本设备浏览器）
  var NAME_KEY = "improvement_names";
  var LAST_NAME_KEY = "improvement_last_name";

  function loadNames() {
    try {
      var arr = JSON.parse(localStorage.getItem(NAME_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function refreshNameSuggestions() {
    var list = $("#deviceNames");
    if (!list) return;
    list.innerHTML = loadNames().map(function (n) {
      return '<option value="' + esc(n) + '"></option>';
    }).join("");
  }

  function rememberName(name) {
    name = (name || "").trim();
    if (!name) return;
    var names = loadNames().filter(function (n) { return n !== name; });
    names.unshift(name);
    names = names.slice(0, 10);
    localStorage.setItem(NAME_KEY, JSON.stringify(names));
    localStorage.setItem(LAST_NAME_KEY, name);
    refreshNameSuggestions();
  }

  function lastName() {
    return localStorage.getItem(LAST_NAME_KEY) || "";
  }

  function pct(n, total) { return total ? Math.round((n / total) * 100) : 0; }

  var toastTimer = null;
  function toast(msg, isErr) {
    var el = $("#toast");
    el.textContent = msg;
    el.className = "toast" + (isErr ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = "toast hidden"; }, 2800);
  }

  // ================================================================
  // Supabase 适配层：把本机版的 api/... 调用映射到 REST / RPC / Storage
  // ================================================================
  var CFG = window.APP_CONFIG || {};
  var SB = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "");
  var configured = !!(
    SB && SB.indexOf("YOUR-PROJECT") === -1 &&
    CFG.SUPABASE_ANON_KEY && String(CFG.SUPABASE_ANON_KEY).indexOf("YOUR-ANON") === -1
  );
  var BUCKET = CFG.PHOTO_BUCKET || "photos";

  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function fmtMD(d) { return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }

  // 周五 14:00 为周节点
  function weekKey(date) {
    var dt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 14, 0, 0);
    var wd = (dt.getDay() + 6) % 7; // 周一=0，周五=4
    var daysBack = (wd - 4 + 7) % 7;
    var cand = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - daysBack, 14, 0, 0);
    if (cand > dt) cand = new Date(cand.getTime() - 7 * 86400000);
    return ymd(cand);
  }
  function weekKeyAt(date) {
    var dt = new Date(date.getTime());
    var wd = (dt.getDay() + 6) % 7;
    var daysBack = (wd - 4 + 7) % 7;
    var cand = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - daysBack, 14, 0, 0);
    if (cand > dt) cand = new Date(cand.getTime() - 7 * 86400000);
    return ymd(cand);
  }

  function weekLabel(key) {
    var s = new Date(String(key) + "T00:00:00");
    var e = new Date(s.getTime() + 7 * 86400000);
    return fmtMD(s) + " 14:00 ~ " + fmtMD(e) + " 14:00";
  }
  function weeksInMonth(month) {
    var parts = String(month).split("-");
    var y = Number(parts[0]), m = Number(parts[1]);
    var out = [], no = 0, d = new Date(y, m - 1, 1), cur = weekKey(new Date());
    while (d.getMonth() === m - 1) {
      if (d.getDay() === 5) {
        no += 1;
        var end = new Date(y, m - 1, d.getDate(), 14, 0, 0);
        var start = new Date(end.getTime() - 7 * 86400000);
        var key = ymd(start);
        out.push({
          key: key, no: no, endMonth: end.getMonth() + 1, endDate: end.getDate(),
          current: key === cur,
          label: "第" + no + "周（" + fmtMD(start) + " 14:00 ~ " + fmtMD(end) + " 14:00）"
        });
      }
      d.setDate(d.getDate() + 1);
    }
    return out;
  }
  function recentMonths(n) {
    var out = [], now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1;
    for (var i = 0; i < n; i++) {
      var mm = m - i, yy = y;
      while (mm <= 0) { mm += 12; yy -= 1; }
      out.push(yy + "-" + pad2(mm));
    }
    return out;
  }

  function sbHeaders(extra) {
    var h = {
      apikey: CFG.SUPABASE_ANON_KEY || "",
      Authorization: "Bearer " + (CFG.SUPABASE_ANON_KEY || "")
    };
    for (var k in (extra || {})) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
    return h;
  }
  function sbFetch(path, opts) {
    opts = opts || {};
    if (!configured) return Promise.reject(new Error("请先在 config.js 配置 Supabase URL 和 anon key"));
    var headers = sbHeaders(opts.headers || {});
    var body = opts.body;
    var raw = (typeof Blob !== "undefined" && body instanceof Blob) ||
              (typeof ArrayBuffer !== "undefined" && body instanceof ArrayBuffer);
    if (body && !raw) {
      if (!headers["Content-Type"]) headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    return fetch(SB + path, {
      method: opts.method || "GET",
      headers: headers,
      body: body
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (!res.ok) {
          var msg = (data && (data.message || data.error || data.hint)) || ("请求失败(" + res.status + ")");
          throw new Error(msg);
        }
        return data;
      });
    });
  }
  function sbRpc(name, params) {
    return sbFetch("/rest/v1/rpc/" + name, { method: "POST", body: params });
  }

  function normalizeEntry(e) {
    if (!e) return e;
    e.avg_score = Number(e.avg_score || 0);
    e.score_count = Number(e.score_count || 0);
    e.final_score = Number(e.final_score || 0);
    if (typeof e.before_photos === "string") {
      try { e.before_photos = JSON.parse(e.before_photos); } catch (x) { e.before_photos = []; }
    }
    if (typeof e.after_photos === "string") {
      try { e.after_photos = JSON.parse(e.after_photos); } catch (x) { e.after_photos = []; }
    }
    e.before_photos = e.before_photos || [];
    e.after_photos = e.after_photos || [];
    return e;
  }

  function dataUrlToBlob(dataUrl) {
    var parts = String(dataUrl).split(",");
    var mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
    var bin = atob(parts[1]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  function uploadPhoto(dataUrl, prefix) {
    var m = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/.exec(String(dataUrl));
    if (!m) return Promise.reject(new Error("图片格式不支持"));
    var ext = m[1].toLowerCase();
    if (ext === "jpeg") ext = "jpg";
    var blob = dataUrlToBlob(dataUrl);
    var name = weekKey(new Date()) + "/" + prefix + "_" + Date.now() + "_" + Math.random().toString(36).slice(2) + "." + ext;
    return sbFetch("/storage/v1/object/" + BUCKET + "/" + name, {
      method: "POST",
      headers: { "Content-Type": blob.type || "image/jpeg", "x-upsert": "false" },
      body: blob
    }).then(function () {
      return SB + "/storage/v1/object/public/" + BUCKET + "/" + name;
    });
  }

  function parseApiPath(path) {
    var p = String(path).replace(/^\/?api\//, "");
    var qi = p.indexOf("?");
    var route = qi >= 0 ? p.slice(0, qi) : p;
    var q = {};
    if (qi >= 0) {
      p.slice(qi + 1).split("&").forEach(function (kv) {
        if (!kv) return;
        var a = kv.split("=");
        q[decodeURIComponent(a[0])] = decodeURIComponent((a[1] || "").replace(/\+/g, " "));
      });
    }
    return { route: route, q: q };
  }

  function loadBaseSb() {
    return Promise.all([
      sbFetch("/rest/v1/project_types?select=id,name&order=id"),
      sbFetch("/rest/v1/branches?select=id,name&order=id"),
      sbFetch("/rest/v1/modules?select=id,branch_id,name&order=id"),
      sbFetch("/rest/v1/areas?select=id,branch_id,name&order=id")
    ]).then(function (r) {
      var pts = r[0] || [], bs = r[1] || [], ms = r[2] || [], as = r[3] || [];
      bs.forEach(function (b) {
        b.modules = ms.filter(function (m) { return m.branch_id === b.id; });
        b.areas = as.filter(function (a) { return a.branch_id === b.id; });
      });
      return { projectTypes: pts, branches: bs };
    });
  }

  function listEntriesSb(q) {
    var parts = ["select=*", "order=created_at.desc"];
    if (q.week) parts.push("week=eq." + encodeURIComponent(q.week));
    if (q.month) parts.push("month=eq." + encodeURIComponent(q.month));
    if (q.months) {
      var ms = q.months.split(",").filter(Boolean);
      if (ms.length) parts.push("month=in.(" + ms.join(",") + ")");
    }
    if (q.branch) parts.push("branch_id=eq." + Number(q.branch));
    return sbFetch("/rest/v1/entries?" + parts.join("&")).then(function (rows) {
      return { items: (rows || []).map(normalizeEntry) };
    });
  }

  function weeklySb(week) {
    return listEntriesSb({ week: week }).then(function (res) {
      var items = res.items || [];
      items.sort(function (a, b) {
        var aa = a.score_count > 0, bb = b.score_count > 0;
        if (aa !== bb) return aa ? -1 : 1;
        if (b.final_score !== a.final_score) return b.final_score - a.final_score;
        if (b.avg_score !== a.avg_score) return b.avg_score - a.avg_score;
        if (b.score_count !== a.score_count) return b.score_count - a.score_count;
        return b.id - a.id;
      });
      return { week: week, label: weekLabel(week), items: items };
    });
  }

  function createEntrySb(body) {
    var branch = state.branches.filter(function (b) { return b.id === Number(body.branchId); })[0];
    if (!branch) return Promise.reject(new Error("分厂不存在，请刷新"));
    var module = (branch.modules || []).filter(function (m) { return m.id === Number(body.moduleId); })[0];
    var area = (branch.areas || []).filter(function (a) { return a.id === Number(body.areaId); })[0];
    var type = state.projectTypes.filter(function (t) { return t.id === Number(body.projectTypeId); })[0];
    if (!module || !area || !type) return Promise.reject(new Error("基础数据不完整，请刷新"));

    var before = Promise.all((body.beforePhotos || []).map(function (u) { return uploadPhoto(u, "before"); }));
    var after = Promise.all((body.afterPhotos || []).map(function (u) { return uploadPhoto(u, "after"); }));
    return Promise.all([before, after]).then(function (urls) {
      return sbRpc("submit_entry_v2", {
        p_branch_id: branch.id,
        p_module_id: module.id,
        p_area_id: area.id,
        p_project_type_id: type.id,
        p_project_name: body.projectName || "",
        p_model_no: body.modelNo || "",
        p_promoter: body.promoter || "",
        p_before_content: body.beforeContent || "",
        p_after_content: body.afterContent || "",
        p_invest_amount: body.investAmount || "",
        p_benefit: body.benefit || "",
        p_before_photos: urls[0],
        p_after_photos: urls[1]
      }).then(function (res) {
        runRetention();
        return res;
      });
    });
  }

  function runRetention(attempt) {
    attempt = attempt || 0;
    if (attempt > 100 || !configured) return;
    api("api/maintenance/old-photos").then(function (data) {
      var cutoff = data && data.cutoff;
      if (!cutoff || cutoff === "0000-01-01") return;
      var paths = (data && data.paths) || [];
      var chain = Promise.resolve();
      for (var i = 0; i < paths.length; i += 50) {
        (function (chunk) {
          chain = chain.then(function () {
            if (!chunk.length) return;
            return sbFetch("/storage/v1/object/" + BUCKET, {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: { prefixes: chunk }
            });
          });
        })(paths.slice(i, i + 50));
      }
      return chain.then(function () {
        return api("api/maintenance/purge");
      }).then(function () {
        runRetention(attempt + 1);
      });
    }).catch(function () {});
  }

  function opForAdmin(body) {
    var map = { project_type: "type", branch: "branch", module: "module", area: "area", entry: "entry" };
    return (map[body.kind] || body.kind) + "_" + body.action;
  }

  function api(path, options) {
    options = options || {};
    var parsed = parseApiPath(path);
    var route = parsed.route, q = parsed.q, body = options.body || {};
    var key = (options.headers && options.headers["X-Admin-Key"]) || (options.admin ? state.adminKey : "") || "";

    if (route === "bootstrap") return loadBaseSb();
    if (route === "months") return Promise.resolve({ months: recentMonths(12) });
    if (route === "weeks") return Promise.resolve({ weeks: weeksInMonth(q.month || monthStr(new Date())) });
    if (route === "current-week") {
      var ck = weekKey(new Date());
      return Promise.resolve({ week: ck, label: weekLabel(ck) });
    }
    if (route === "config") return Promise.resolve({ title: "331 改善平台" });
    if (route === "entries") {
      if ((options.method || "GET").toUpperCase() === "POST") return createEntrySb(body);
      return listEntriesSb(q);
    }
    if (route === "ranking/weekly") return weeklySb(q.week);
    if (route === "scoring/status") {
      return sbRpc("scoring_status", { p_branch: Number(q.branch), p_week: q.week });
    }
    if (route === "scoring/start") {
      return sbRpc("admin_exec", {
        p_key: key, p_op: "start_scoring",
        p_payload: { branchId: Number(body.branchId), week: body.week }
      });
    }
    if (route === "scores") {
      if ((options.method || "GET").toUpperCase() === "POST") {
        return sbRpc("submit_score", {
          p_entry: Number(body.entryId), p_scorer: body.scorer, p_score: Number(body.score)
        });
      }
      return sbRpc("admin_exec", {
        p_key: key, p_op: "score_details",
        p_payload: { branchId: Number(q.branch), week: q.week }
      });
    }
    if (route === "admin/login") {
      return sbRpc("admin_exec", { p_key: body.key, p_op: "verify", p_payload: {} });
    }
    if (route === "admin/data") {
      return sbRpc("admin_exec", { p_key: key, p_op: opForAdmin(body), p_payload: body });
    }
    if (route === "admin/key") {
      return sbRpc("change_factory_key", { p_key: key, p_new: body.newKey });
    }
    if (route === "admin/main-scorer") {
      return sbRpc("admin_exec", {
        p_key: key, p_op: "set_main_scorer",
        p_payload: { branchId: Number(body.branchId), week: body.week, mainScorer: body.mainScorer }
      });
    }
    if (route === "admin/end-scoring") {
      return sbRpc("end_scoring", {
        p_key: key, p_branch: Number(body.branchId), p_week: body.week
      });
    }
    if (route === "admin/branch-key") {
      return sbRpc("admin_exec", {
        p_key: key, p_op: "set_branch_key",
        p_payload: { branchId: Number(body.branchId), newKey: body.newKey }
      });
    }
    if (route === "admin/branch-key-status") {
      return sbRpc("admin_exec", {
        p_key: key, p_op: "branch_key_status", p_payload: {}
      });
    }
    if (route === "maintenance/old-photos") {
      return sbRpc("maintenance_old_photos", {});
    }
    if (route === "maintenance/purge") {
      return sbRpc("maintenance_purge_old", {});
    }
    if (route === "scorer-status") {
      return sbRpc("scorer_status", {
        p_scorer: q.scorer || "", p_branch: Number(q.branch), p_week: q.week
      });
    }
    return Promise.reject(new Error("未知接口：" + route));
  }

  // ---------------------------------------------------------------- exports
  var pendingDownload = null;

  function isWeChatUA() {
    return /MicroMessenger/i.test(navigator.userAgent || "");
  }
  function isMobileUA() {
    return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  }
  function isDesktopChrome() {
    var ua = navigator.userAgent || "";
    return /Chrome\//.test(ua) && !/Edg\//.test(ua) && !/OPR\//.test(ua) && !isMobileUA();
  }

  function downloadBlob(blob, filename) {
    if (window.navigator && window.navigator.msSaveOrOpenBlob) {
      window.navigator.msSaveOrOpenBlob(blob, filename || "download");
      return;
    }
    var a = document.createElement("a");
    var obj = URL.createObjectURL(blob);
    a.href = obj;
    a.download = filename || "download";
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(obj); a.remove(); }, 60000);
  }

  function offerDownload(blob, filename, label) {
    if (isDesktopChrome()) {
      downloadBlob(blob, filename);
      toast("已开始下载");
      return;
    }
    var file = null;
    try { file = new File([blob], filename, { type: blob.type || "application/octet-stream" }); } catch (e) {}
    pendingDownload = { blob: blob, filename: filename, file: file };
    $("#downloadTitle").textContent = (label || "文件") + "已生成";
    var hint = "点击下面按钮保存文件。";
    if (isWeChatUA()) {
      hint = "微信里可能无法直接下载：请点右上角 ··· → 在浏览器打开，再点下面的按钮保存。";
    } else if (isMobileUA()) {
      hint = "点击“保存 / 分享”后，选择保存到文件，或分享到微信/钉钉。";
    } else {
      hint = "点击“保存文件”即可下载；如果没反应，请换 Chrome 再试。";
    }
    $("#downloadHint").textContent = hint;
    var canShare = false;
    try {
      canShare = !!(isMobileUA() && file && navigator.canShare && navigator.canShare({ files: [file] }));
    } catch (e) {}
    $("#downloadNowBtn").textContent = canShare ? "保存 / 分享" : "保存文件";
    $("#downloadModal").classList.remove("hidden");
  }

  async function savePendingDownload() {
    var d = pendingDownload;
    if (!d) return;
    var canShare = false;
    try {
      canShare = !!(isMobileUA() && d.file && navigator.canShare && navigator.canShare({ files: [d.file] }));
    } catch (e) {}
    if (canShare) {
      try {
        await navigator.share({ files: [d.file], title: d.filename });
        $("#downloadModal").classList.add("hidden");
        pendingDownload = null;
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
    }
    downloadBlob(d.blob, d.filename);
    $("#downloadModal").classList.add("hidden");
    pendingDownload = null;
  }

  function imageToDataUrl(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("图片读取失败");
      return r.blob();
    }).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(fr.result); };
        fr.onerror = reject;
        fr.readAsDataURL(blob);
      });
    });
  }

  function toJpegBytes(url, aspect) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("图片读取失败");
      return r.blob();
    }).then(function (blob) {
      return createImageBitmap(blob).then(function (bmp) {
        var sw = bmp.width, sh = bmp.height;
        if (sw / sh > aspect) sw = Math.round(sh * aspect);
        else sh = Math.round(sw / aspect);
        var sx = Math.round((bmp.width - sw) / 2);
        var sy = Math.round((bmp.height - sh) / 2);
        var canvas = document.createElement("canvas");
        canvas.width = sw; canvas.height = sh;
        canvas.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
        return new Promise(function (resolve, reject) {
          canvas.toBlob(function (b) {
            if (!b) return reject(new Error("图片转换失败"));
            b.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); }).catch(reject);
          }, "image/jpeg", 0.85);
        });
      });
    });
  }

  function xmlEsc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function pptText(s) {
    return xmlEsc(String(s == null ? "" : s).replace(/\r\n/g, "\n").replace(/\n/g, "  "));
  }

  function setRunColor(xml, token, color) {
    var marker = "<a:t>" + token + "</a:t>";
    var idx = xml.indexOf(marker);
    if (idx === -1) return xml;
    var start = xml.lastIndexOf("<a:r>", idx);
    var end = xml.indexOf("</a:r>", idx);
    if (start === -1 || end === -1) return xml;
    var run = xml.slice(start, end + 6);
    var fill = '<a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill>';
    var next = run.replace(/<a:solidFill>[\s\S]*?<\/a:solidFill>/, fill);
    if (next === run) {
      next = run.replace(/<a:rPr([^>]*)\/>/, '<a:rPr$1>' + fill + "</a:rPr>");
    }
    if (next === run) {
      next = run.replace(/<a:rPr([^>]*)>/, "<a:rPr$1>" + fill);
    }
    return xml.slice(0, start) + next + xml.slice(end + 6);
  }

  async function exportExcel(months, branch, filters) {
    if (typeof ExcelJS === "undefined") { toast("ExcelJS 未加载", true); return; }
    toast("正在生成 Excel…");
    var ms = (months ? String(months).split(",") : [monthStr(new Date())]).filter(Boolean);
    var url = "/rest/v1/entries?select=*&order=created_at.asc";
    if (ms.length === 1) url += "&month=eq." + encodeURIComponent(ms[0]);
    else url += "&month=in.(" + ms.map(encodeURIComponent).join(",") + ")";
    if (branch) url += "&branch_id=eq." + Number(branch);
    filters = filters || {};
    if (filters.promoter) url += "&promoter=eq." + encodeURIComponent(filters.promoter);
    var rows = await sbFetch(url);
    rows = (rows || []).map(normalizeEntry);

    function weekMeta(key) {
      var start = new Date(String(key || "") + "T00:00:00");
      if (isNaN(start.getTime())) return null;
      var end = new Date(start.getTime() + 7 * 86400000);
      var no = Math.floor((end.getDate() - 1) / 7) + 1;
      return {
        label: (end.getMonth() + 1) + "月第" + cnNum(no) + "周",
        endMonth: end.getMonth() + 1,
        no: no
      };
    }

    var groups = {};
    rows.forEach(function (it) {
      var k = it.week || "未分周";
      if (!groups[k]) groups[k] = [];
      groups[k].push(it);
    });
    var keys = Object.keys(groups).sort();
    if (!keys.length) keys = ["未分周"];

    var widths = [5, 11, 12, 12, 22, 62, 18, 18, 10, 11, 11];
    var headers = ["序号", "提报时间", "分厂", "项目来源", "项目名称", "改善内容", "改善前", "改善后", "改善线体", "推进人", "模块"];
    var titleFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00B0F0" } };
    var thin = { style: "thin", color: { argb: "FFB7D7EA" } };
    var border = { top: thin, left: thin, bottom: thin, right: thin };

    var wb = new ExcelJS.Workbook();
    var usedNames = {};
    for (var g = 0; g < keys.length; g++) {
      var key = keys[g];
      var items = groups[key] || [];
      var meta = weekMeta(key);
      var baseName = meta ? "第" + cnNum(meta.no) + "周" : "改善项目";
      var sheetName = baseName;
      if (usedNames[sheetName] && meta) sheetName = meta.endMonth + "月" + baseName;
      var originalName = sheetName;
      var suffix = 2;
      while (usedNames[sheetName]) sheetName = originalName + "(" + (suffix++) + ")";
      usedNames[sheetName] = true;

      var ws = wb.addWorksheet(sheetName);
      ws.columns = widths.map(function (w) { return { width: w }; });
      ws.mergeCells("A1:K1");
      var title = ws.getCell("A1");
      title.value = (meta ? meta.label : "") + "331改善项目";
      title.font = { name: "微软雅黑", size: 12, bold: true };
      title.alignment = { horizontal: "center", vertical: "center" };
      title.fill = titleFill;
      title.border = border;
      ws.getRow(1).height = 24;

      var head = ws.getRow(2);
      headers.forEach(function (h, i) {
        var c = head.getCell(i + 1);
        c.value = h;
        c.font = { name: "微软雅黑", size: 11 };
        c.fill = titleFill;
        c.alignment = { horizontal: "center", vertical: "center" };
        c.border = border;
      });
      head.height = 24;

      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var r = j + 3;
        var content = "改善前：" + (it.before_content || "") + "\n改善后：" + (it.after_content || "");
        if (it.invest_amount) content += "\n投入金额：" + it.invest_amount;
        if (it.benefit) content += "\n改善收益：" + it.benefit;
        var row = ws.getRow(r);
        var vals = [
          j + 1,
          it.created_at ? new Date(it.created_at) : "",
          it.branch_name || "",
          it.project_type_name || "",
          it.project_name || "",
          content,
          "",
          "",
          it.area_name || "",
          it.promoter || "",
          it.module_name || ""
        ];
        vals.forEach(function (v, i) {
          var c = row.getCell(i + 1);
          c.value = v;
          c.font = { name: "微软雅黑", size: i === 5 ? 10 : 11 };
          c.alignment = {
            horizontal: i === 5 ? "left" : "center",
            vertical: "center",
            wrapText: i === 5 || i === 4
          };
          c.border = border;
        });
        row.getCell(2).numFmt = "yyyy-mm-dd";
        row.height = 96;

        var beforeUrl = it.before_photos && it.before_photos[0];
        var afterUrl = it.after_photos && it.after_photos[0];
        if (beforeUrl) {
          try {
            var bUrl = await imageToDataUrl(beforeUrl);
            var bExt = (bUrl.match(/^data:image\/(\w+)/) || [])[1] || "jpeg";
            if (bExt === "jpg") bExt = "jpeg";
            var bId = wb.addImage({ base64: bUrl, extension: bExt });
            ws.addImage(bId, { tl: { col: 6, row: r - 1 }, ext: { width: 120, height: 90 } });
          } catch (e) {}
        }
        if (afterUrl) {
          try {
            var aUrl = await imageToDataUrl(afterUrl);
            var aExt = (aUrl.match(/^data:image\/(\w+)/) || [])[1] || "jpeg";
            if (aExt === "jpg") aExt = "jpeg";
            var aId = wb.addImage({ base64: aUrl, extension: aExt });
            ws.addImage(aId, { tl: { col: 7, row: r - 1 }, ext: { width: 120, height: 90 } });
          } catch (e) {}
        }
      }
      ws.pageSetup.orientation = "landscape";
      ws.pageSetup.paperSize = 9;
      ws.pageSetup.margins = { left: 0, right: 0, top: 0, bottom: 0, header: 0, footer: 0 };
    }

    var monthLabels = ms.map(function (m) { return Number(String(m).split("-")[1]) + "月"; });
    var label = monthLabels.length === 1 ? monthLabels[0] : (monthLabels[0] + "-" + monthLabels[monthLabels.length - 1]);
    var branchName = "";
    if (branch) {
      var b = state.branches.filter(function (x) { return String(x.id) === String(branch); })[0];
      branchName = b ? b.name : "";
    }
    branchName = branchName || "全部分厂";
    branchName = String(branchName).replace(/[\\/:*?"<>|]/g, "_");
    var buf = await wb.xlsx.writeBuffer();
    offerDownload(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), branchName + label + "331改善.xlsx", "Excel");
  }
  async function exportBA(entryId) {
    if (typeof JSZip === "undefined") { toast("JSZip 未加载", true); return; }
    toast("正在生成 BA…");
    var arr = await sbFetch("/rest/v1/entries?id=eq." + Number(entryId) + "&select=*");
    var it = normalizeEntry((arr || [])[0]);
    if (!it) { toast("项目不存在", true); return; }
    var tpl = await fetch("ba-template-20261204.pptx", { cache: "force-cache" }).then(function (r) {
      if (!r.ok) throw new Error("BA 模板加载失败");
      return r.arrayBuffer();
    });
    var zip = await JSZip.loadAsync(tpl);
    var slidePath = null;
    zip.forEach(function (path) {
      if (!slidePath && /^ppt\/slides\/slide\d+\.xml$/.test(path)) slidePath = path;
    });
    if (!slidePath) { toast("BA 模板结构异常", true); return; }
    var xml = await zip.file(slidePath).async("string");

    var created = String(it.created_at || "").slice(0, 10).replace(/-/g, ".");
    xml = setRunColor(xml, "{{BENEFIT}}", "FF0000");
    xml = setRunColor(xml, "{{INVEST}}", "FF0000");
    var map = {
      "{{PROJECT_NAME}}": pptText(it.project_name),
      "{{TYPE}}": pptText(it.project_type_name),
      "{{DATE}}": pptText(created),
      "{{AREA}}": pptText(it.branch_name || "—"),
      "{{PERSON}}": pptText(it.promoter || "—"),
      "{{BEFORE}}": pptText("改善前：\n" + (it.before_content || "")),
      "{{AFTER}}": pptText("改善后：\n" + (it.after_content || "")),
      "{{BENEFIT}}": pptText(it.benefit || "待补充"),
      "{{INVEST}}": pptText(it.invest_amount || "待补充")
    };
    Object.keys(map).forEach(function (k) { xml = xml.split(k).join(map[k]); });
    zip.file(slidePath, xml);

    try {
      if (it.before_photos && it.before_photos[0]) {
        zip.file("ppt/media/image6.jpg", await toJpegBytes(it.before_photos[0], 4 / 3));
      }
      if (it.after_photos && it.after_photos[0]) {
        zip.file("ppt/media/image7.jpg", await toJpegBytes(it.after_photos[0], 4 / 3));
      }
    } catch (e) {}

    var blob = await zip.generateAsync({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      compression: "DEFLATE"
    });
    var safeName = String(it.project_name || "BA").replace(/[\\/:*?"<>|]/g, "_").slice(0, 40);
    offerDownload(blob, "BA_" + safeName + ".pptx", "BA");
  }

  function downloadFile(url, filename) {
    var u = String(url || "");
    if (u.indexOf("export-ba") !== -1) {
      var q1 = new URLSearchParams((u.split("?")[1] || ""));
      exportBA(q1.get("entryId")).catch(function (err) { toast(err.message, true); });
      return;
    }
    if (u.indexOf("export") !== -1) {
      var q2 = new URLSearchParams((u.split("?")[1] || ""));
      exportExcel(q2.get("months"), q2.get("branch")).catch(function (err) { toast(err.message, true); });
      return;
    }
    fetch(u).then(function (res) {
      if (!res.ok) throw new Error("下载失败 (" + res.status + ")");
      return res.blob();
    }).then(function (blob) {
      downloadBlob(blob, filename);
    }).catch(function (err) { toast(err.message, true); });
  }

  // ---------------------------------------------------------------- tabs
  function switchTab(name) {
    $all(".tab").forEach(function (t) { t.classList.toggle("active", t.dataset.tab === name); });
    $all(".page").forEach(function (p) { p.classList.toggle("active", p.id === "page-" + name); });
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (name === "rank") loadRank();
  }

  // ---------------------------------------------------------------- bootstrap
  function loadBootstrap() {
    return api("api/bootstrap").then(function (data) {
      state.projectTypes = data.projectTypes || [];
      state.branches = data.branches || [];
      populateProjectTypes();
      populateBranches();
      populateBranchFilter();
      if (state.adminKey) { renderTypeChips(); renderAdminBranches(); }
    });
  }

  function loadMonths() {
    return api("api/months").then(function (data) {
      state.months = data.months || [];
      var sel = $("#monthPickerRank");
      sel.innerHTML = state.months.map(function (m) {
        return '<option value="' + m + '">' + m.replace("-", " 年 ") + " 月</option>";
      }).join("");
      if (state.months.indexOf(state.rankMonth) === -1) {
        state.rankMonth = state.months[0] || monthStr(new Date());
      }
      sel.value = state.rankMonth;
      renderMonthMenu();
    });
  }

  function renderMonthMenu() {
    var btn = $("#monthDropdownBtn");
    var n = state.selectedMonths.length;
    btn.textContent = n === 0 ? "选择月份（默认当月）" : (n === 1 ? state.selectedMonths[0] : "已选 " + n + " 个月份");
    $("#monthMenu").innerHTML = state.months.map(function (m) {
      var on = state.selectedMonths.indexOf(m) !== -1;
      return '<label class="dropdown-item"><input type="checkbox" value="' + m + '"' + (on ? " checked" : "") + " /> <span>" + m + "</span></label>";
    }).join("") + '<div class="dropdown-clear" id="monthClear">清空选择</div>';
  }

  function loadWeeksForMonth(month) {
    return api("api/weeks?month=" + encodeURIComponent(month)).then(function (data) {
      state.weeks = data.weeks || [];
      var sel = $("#weekPicker");
      sel.innerHTML = state.weeks.map(function (w) {
        return '<option value="' + w.key + '">' + esc(w.label) + (w.current ? " 本周" : "") + "</option>";
      }).join("");
      var cur = state.weeks.filter(function (w) { return w.current; })[0];
      var exists = state.weeks.some(function (w) { return w.key === state.rankWeek; });
      if (cur) state.rankWeek = cur.key;
      else if (!exists) state.rankWeek = state.weeks.length ? state.weeks[state.weeks.length - 1].key : "";
      sel.value = state.rankWeek;
    });
  }

  function populateBranchFilter() {
    var sel = $("#branchFilter");
    var cur = state.rankBranch;
    sel.innerHTML = '<option value="">全部分厂</option>' + state.branches.map(function (b) {
      return '<option value="' + b.id + '">' + esc(b.name) + "</option>";
    }).join("");
    sel.value = cur;
  }

  function populateProjectTypes() {
    var sel = $("#projectTypeSelect");
    sel.innerHTML = '<option value="">请选择项目类型</option>' +
      state.projectTypes.map(function (t) {
        return '<option value="' + t.id + '">' + esc(t.name) + "</option>";
      }).join("");
    recomputeProjectName();
  }

  function populateBranches() {
    var bs = $("#branchSelect");
    bs.innerHTML = '<option value="">请选择分厂</option>' +
      state.branches.map(function (b) {
        return '<option value="' + b.id + '">' + esc(b.name) + "</option>";
      }).join("");
    populateModules();
    populateAreas();
  }

  function currentBranch() {
    var id = Number($("#branchSelect").value);
    return state.branches.filter(function (b) { return b.id === id; })[0] || null;
  }

  function optionText(sel) {
    if (!sel.value) return "";
    var opt = sel.options[sel.selectedIndex];
    return opt ? opt.textContent.trim() : "";
  }

  function autoProjectName() {
    return [
      optionText($("#areaSelect")),
      $("#modelInput").value.trim(),
      optionText($("#projectTypeSelect"))
    ].filter(Boolean).join(" ");
  }

  function recomputeProjectName(force) {
    if (state.projectNameManual && !force) return;
    $("#projectInput").value = autoProjectName();
  }

  function populateModules() {
    var branch = currentBranch();
    var sel = $("#moduleSelect");
    if (!branch) { sel.innerHTML = '<option value="">请先选择分厂</option>'; return; }
    sel.innerHTML = '<option value="">请选择模块</option>' + branch.modules.map(function (m) {
      return '<option value="' + m.id + '">' + esc(m.name) + "</option>";
    }).join("");
  }

  function populateAreas() {
    var branch = currentBranch();
    var sel = $("#areaSelect");
    if (!branch) { sel.innerHTML = '<option value="">请先选择分厂</option>'; return; }
    sel.innerHTML = '<option value="">请选择改善区域</option>' + branch.areas.map(function (a) {
      return '<option value="' + a.id + '">' + esc(a.name) + "</option>";
    }).join("");
    recomputeProjectName();
  }

  // ---------------------------------------------------------------- photos
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 1600;
          var w = img.width, h = img.height;
          if (w > max || h > max) {
            var ratio = Math.min(max / w, max / h);
            w = Math.round(w * ratio); h = Math.round(h * ratio);
          }
          var canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function addPhotos(group, files) {
    var list = Array.prototype.slice.call(files);
    if (!list.length) return;
    var room = MAX_PHOTOS - state.photos[group].length;
    if (room <= 0) { toast("最多上传 " + MAX_PHOTOS + " 张", true); return; }
    list = list.slice(0, room);
    Promise.all(list.map(compressImage)).then(function (urls) {
      state.photos[group] = state.photos[group].concat(urls);
      renderPhotos(group);
      if (files.length > room) toast("已保留前 " + room + " 张", true);
    }).catch(function () { toast("图片处理失败，请重试", true); });
  }

  function readClipboardImages() {
    return new Promise(function (resolve, reject) {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        reject(new Error("当前浏览器不支持读取剪贴板，请用「电脑上传」"));
        return;
      }
      navigator.clipboard.read().then(function (items) {
        var jobs = [];
        items.forEach(function (item) {
          item.types.forEach(function (type) {
            if (/^image\//.test(type)) {
              jobs.push(item.getType(type).then(function (blob) {
                var ext = type.split("/")[1] || "jpg";
                if (ext === "jpeg") ext = "jpg";
                return new File([blob], "clipboard_" + Date.now() + "." + ext, { type: type });
              }));
            }
          });
        });
        return Promise.all(jobs);
      }).then(function (files) {
        if (!files.length) reject(new Error("剪贴板里没有图片"));
        else resolve(files);
      }).catch(reject);
    });
  }

  function pasteFormPhotos(group) {
    readClipboardImages().then(function (files) {
      addPhotos(group, files);
    }).catch(function (err) { toast(err.message, true); });
  }

  function pasteEditPhotos(group) {
    readClipboardImages().then(function (files) {
      addPhotoEdit(group, files);
    }).catch(function (err) { toast(err.message, true); });
  }

  function renderPhotos(group) {
    $("#" + group + "List").innerHTML = state.photos[group].map(function (url, i) {
      var safe = esc(url);
      return '<div class="thumb"><img src="' + safe + '" data-view="' + safe + '" alt="照片" />' +
        '<button type="button" class="del" data-del="' + group + '" data-index="' + i + '">✕</button></div>';
    }).join("");
  }

  // ---------------------------------------------------------------- submit
  function submitEntry(e) {
    e.preventDefault();
    recomputeProjectName();
    if (!$("#projectInput").value.trim()) recomputeProjectName(true);
    var payload = {
      branchId: Number($("#branchSelect").value),
      projectTypeId: Number($("#projectTypeSelect").value),
      moduleId: Number($("#moduleSelect").value),
      areaId: Number($("#areaSelect").value),
      projectName: $("#projectInput").value.trim(),
      beforeContent: $("#beforeContentInput").value.trim(),
      afterContent: $("#afterContentInput").value.trim(),
      modelNo: $("#modelInput").value.trim(),
      promoter: $("#promoterInput").value.trim(),
      investAmount: $("#investInput").value.trim(),
      benefit: $("#benefitInput").value.trim(),
      beforePhotos: state.photos.before,
      afterPhotos: state.photos.after
    };
    if (!payload.branchId) { toast("请选择分厂", true); return; }
    if (!payload.projectTypeId) { toast("请选择项目类型", true); return; }
    if (!payload.moduleId) { toast("请选择模块", true); return; }
    if (!payload.areaId) { toast("请选择改善区域", true); return; }
    if (!payload.projectName) { toast("请填写项目名称", true); return; }
    if (!payload.beforeContent) { toast("请填写改善前内容描述", true); return; }
    if (!payload.afterContent) { toast("请填写改善后内容描述", true); return; }
    if (payload.promoter) rememberName(payload.promoter);

    var btn = $("#submitBtn");
    btn.disabled = true;
    btn.textContent = "提交中…";
    api("api/entries", { method: "POST", body: payload }).then(function (res) {
      toast("提交成功");
      $("#entryForm").reset();
      if (lastName()) $("#promoterInput").value = lastName();
      state.photos.before = [];
      state.photos.after = [];
      state.projectNameManual = false;
      renderPhotos("before");
      renderPhotos("after");
      populateProjectTypes();
      populateBranches();
      state.rankWeek = res.week;
      btn.disabled = false;
      btn.textContent = "提交改善";
      loadMonths().then(function () {
        return loadWeeksForMonth(state.rankMonth);
      }).then(function () {
        switchTab("rank");
      }).catch(function () {});
    }).catch(function (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = "提交改善";
    });
  }

  // ---------------------------------------------------------------- bulk import
  function bulkCellText(row, col) {
    if (!col) return "";
    var cell = row.getCell(col);
    var v = cell.value;
    if (v && typeof v === "object" && v.richText) {
      return v.richText.map(function (x) { return x.text || ""; }).join("").trim();
    }
    return String(cell.text == null ? "" : cell.text).trim();
  }

  function parseBulkDate(cell) {
    var v = cell.value;
    if (v instanceof Date && !isNaN(v.getTime())) {
      var hh = v.getUTCHours(), mm = v.getUTCMinutes();
      var hasTime = hh !== 0 || mm !== 0;
      return { y: v.getUTCFullYear(), m: v.getUTCMonth() + 1, d: v.getUTCDate(), hh: hasTime ? hh : 14, mm: hasTime ? mm : 0, hasTime: hasTime };
    }
    if (typeof v === "number" && isFinite(v)) {
      var d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
      var h2 = d.getUTCHours(), m2 = d.getUTCMinutes();
      var has2 = h2 !== 0 || m2 !== 0;
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: has2 ? h2 : 14, mm: has2 ? m2 : 0, hasTime: has2 };
    }
    var text = String(cell.text == null ? "" : cell.text).trim();
    var m = text.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), day = Number(m[3]);
    var dt = new Date(y, mo - 1, day);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== day) return null;
    var tm = text.match(/[ T](\d{1,2}):(\d{2})/);
    return { y: y, m: mo, d: day, hh: tm ? Number(tm[1]) : 14, mm: tm ? Number(tm[2]) : 0, hasTime: !!tm };
  }

  function findBranchItem(list, name) {
    var key = String(name || "").trim().toLowerCase();
    if (!key) return null;
    return (list || []).filter(function (x) { return String(x.name || "").trim().toLowerCase() === key; })[0] || null;
  }

  async function downloadBulkTemplate() {
    if (typeof ExcelJS === "undefined") { toast("ExcelJS 未加载", true); return; }
    var branch = currentBranch();
    if (!branch) { toast("请先选择分厂", true); return; }
    var mods = branch.modules || [];
    var areas = branch.areas || [];
    var types = state.projectTypes || [];
    if (!mods.length || !areas.length || !types.length) {
      toast("该分厂还没维护模块/改善区域/项目类型", true);
      return;
    }
    toast("正在生成模板…");
    try {
      var wb = new ExcelJS.Workbook();
      var ws = wb.addWorksheet("项目填报");
      var headers = ["模块", "改善区域", "项目类型", "项目名称", "改善对象/型号", "改善推进员", "改善前内容描述", "改善后内容描述", "投入金额", "改善收益", "完成时间"];
      ws.addRow(headers);
      ws.columns = [
        { width: 14 }, { width: 14 }, { width: 14 }, { width: 30 }, { width: 18 },
        { width: 14 }, { width: 46 }, { width: 46 }, { width: 14 }, { width: 24 }, { width: 14 }
      ];
      var head = ws.getRow(1);
      head.height = 28;
      head.eachCell(function (cell) {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
        cell.alignment = { vertical: "middle", horizontal: "center" };
      });
      ws.views = [{ state: "frozen", ySplit: 1 }];
      ws.getColumn(11).numFmt = "yyyy-mm-dd";

      var dataWs = wb.addWorksheet("基础数据");
      dataWs.addRow(["模块", "改善区域", "项目类型"]);
      var maxLen = Math.max(mods.length, areas.length, types.length);
      for (var i = 0; i < maxLen; i++) {
        dataWs.addRow([mods[i] ? mods[i].name : "", areas[i] ? areas[i].name : "", types[i] ? types[i].name : ""]);
      }
      dataWs.getRow(1).font = { bold: true };
      dataWs.columns = [{ width: 20 }, { width: 20 }, { width: 20 }];

      var modFormula = "'基础数据'!$A$2:$A$" + (mods.length + 1);
      var areaFormula = "'基础数据'!$B$2:$B$" + (areas.length + 1);
      var typeFormula = "'基础数据'!$C$2:$C$" + (types.length + 1);
      for (var r = 2; r <= 201; r++) {
        ws.getCell(r, 1).dataValidation = { type: "list", allowBlank: false, formulae: [modFormula] };
        ws.getCell(r, 2).dataValidation = { type: "list", allowBlank: false, formulae: [areaFormula] };
        ws.getCell(r, 3).dataValidation = { type: "list", allowBlank: false, formulae: [typeFormula] };
        ws.getCell(r, 11).numFmt = "yyyy-mm-dd";
      }

      var note = wb.addWorksheet("填写说明");
      note.addRow(["331改善项目批量导入模板"]);
      note.addRow(["分厂", branch.name]);
      note.addRow(["填写要求", "在「项目填报」表从第 2 行开始填写，不要修改表头或删除「基础数据」表。"]);
      note.addRow(["完成时间", "填写完成日期，例如 2026-12-04，默认按当天 14:00 计算；如需精确到时间，可填 2026-12-04 10:00。系统按周五 14:00 自动匹配周次。"]);
      note.addRow(["说明", "模块、改善区域、项目类型可从下拉选择；项目名称为空时自动按「区域 + 对象 + 类型」生成。"]);
      note.addRow(["说明", "投入金额、改善收益为选填，会同步到 Excel、BA 和项目明细。"]);
      note.addRow(["说明", "批量导入不含照片；导入后可在项目卡片里补看/补传。"]);
      note.getColumn(1).width = 16;
      note.getColumn(2).width = 80;
      note.getCell("A1").font = { bold: true, size: 14 };

      var buf = await wb.xlsx.writeBuffer();
      var blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      var safeBranch = String(branch.name || "分厂").replace(/[\\/:*?"<>|]/g, "_");
      offerDownload(blob, "331改善批量导入模板_" + safeBranch + ".xlsx", "Excel模板");
    } catch (err) {
      toast(err.message || "模板生成失败", true);
    }
  }

  async function parseBulkFile(file) {
    if (typeof ExcelJS === "undefined") { toast("ExcelJS 未加载", true); return; }
    var branch = currentBranch();
    if (!branch) { toast("请先选择分厂", true); return; }
    if (!/\.xlsx$/i.test(file.name || "")) { toast("请选择 .xlsx 文件", true); return; }
    toast("正在读取 Excel…");
    try {
      var buf = await file.arrayBuffer();
      var wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      var ws = wb.getWorksheet("项目填报") || wb.worksheets[0];
      if (!ws) throw new Error("Excel 里没有可读取的工作表");
      var headRow = ws.getRow(1);
      var map = {};
      headRow.eachCell({ includeEmpty: false }, function (cell, col) {
        var h = String(cell.text == null ? "" : cell.text).trim();
        if (h) map[h] = col;
      });
      function col() {
        for (var i = 0; i < arguments.length; i++) if (map[arguments[i]]) return map[arguments[i]];
        return 0;
      }
      var cMod = col("模块"), cArea = col("改善区域", "区域"), cType = col("项目类型");
      var cName = col("项目名称"), cModel = col("改善对象/型号", "改善对象", "型号");
      var cPromoter = col("改善推进员", "推进员");
      var cBefore = col("改善前内容描述", "改善前"), cAfter = col("改善后内容描述", "改善后");
      var cInvest = col("投入金额"), cBenefit = col("改善收益");
      var cDate = col("完成时间", "完成日期");
      if (!cMod || !cArea || !cType || !cName || !cBefore || !cAfter || !cDate) {
        throw new Error("模板表头不完整，请使用本页下载的模板");
      }

      var rows = [];
      for (var r = 2; r <= ws.rowCount; r++) {
        var row = ws.getRow(r);
        var modName = bulkCellText(row, cMod);
        var areaName = bulkCellText(row, cArea);
        var typeName = bulkCellText(row, cType);
        var projectName = bulkCellText(row, cName);
        var model = bulkCellText(row, cModel);
        var promoter = bulkCellText(row, cPromoter);
        var before = bulkCellText(row, cBefore);
        var after = bulkCellText(row, cAfter);
        var invest = bulkCellText(row, cInvest);
        var benefit = bulkCellText(row, cBenefit);
        var dateText = bulkCellText(row, cDate);
        if (!modName && !areaName && !typeName && !projectName && !model && !promoter && !before && !after && !invest && !benefit && !dateText) continue;

        var mod = findBranchItem(branch.modules, modName);
        var area = findBranchItem(branch.areas, areaName);
        var type = findBranchItem(state.projectTypes, typeName);
        var dt = parseBulkDate(row.getCell(cDate));
        var errors = [];
        if (!mod) errors.push("模块不存在");
        if (!area) errors.push("改善区域不存在");
        if (!type) errors.push("项目类型不存在");
        if (!dt) errors.push("完成时间格式不正确");
        var finalName = projectName || [areaName, model, typeName].filter(Boolean).join(" ");
        if (!finalName) errors.push("项目名称不能为空");
        if (!before) errors.push("改善前描述为空");
        if (!after) errors.push("改善后描述为空");

        var iso = dt ? dt.y + "-" + pad2(dt.m) + "-" + pad2(dt.d) + "T" + pad2(dt.hh) + ":" + pad2(dt.mm) + ":00+08:00" : "";
        var week = dt ? weekKeyAt(new Date(dt.y, dt.m - 1, dt.d, dt.hh, dt.mm, 0)) : "";
        rows.push({
          row: r,
          module_id: mod ? mod.id : null,
          module_name: mod ? mod.name : modName,
          area_id: area ? area.id : null,
          area_name: area ? area.name : areaName,
          project_type_id: type ? type.id : null,
          project_type_name: type ? type.name : typeName,
          project_name: finalName,
          model_no: model,
          promoter: promoter,
          before_content: before,
          after_content: after,
          invest_amount: invest,
          benefit: benefit,
          completed_at: iso,
          week: week,
          dateText: dt ? dt.y + "-" + pad2(dt.m) + "-" + pad2(dt.d) + (dt.hasTime ? " " + pad2(dt.hh) + ":" + pad2(dt.mm) : "") : dateText,
          errors: errors
        });
      }
      state.bulkRows = rows;
      renderBulkPreview();
      if (!rows.length) toast("Excel 里没有可导入的数据", true);
    } catch (err) {
      state.bulkRows = [];
      renderBulkPreview();
      toast(err.message || "Excel 读取失败", true);
    }
  }

  function renderBulkPreview() {
    var rows = state.bulkRows || [];
    var wrap = $("#bulkPreviewWrap");
    var summary = $("#bulkSummary");
    var errorBox = $("#bulkErrorList");
    if (!rows.length) {
      wrap.classList.add("hidden");
      summary.classList.add("hidden");
      errorBox.classList.add("hidden");
      $("#bulkImportBtn").disabled = true;
      return;
    }
    var valid = rows.filter(function (r) { return !r.errors.length; });
    var bad = rows.filter(function (r) { return r.errors.length; });
    summary.classList.remove("hidden");
    summary.innerHTML = "共 " + rows.length + " 行，可导入 <b style=\"color:#0f766e\">" + valid.length + "</b> 条" +
      (bad.length ? "，<span style=\"color:#b91c1c\">" + bad.length + " 条有误</span>" : "");
    errorBox.classList.toggle("hidden", !bad.length);
    errorBox.innerHTML = bad.map(function (r) {
      return "第 " + r.row + " 行：" + esc(r.errors.join("；"));
    }).join("<br />");
    $("#bulkCount").textContent = valid.length + " 项";
    var html = "<thead><tr><th>行</th><th>周次</th><th>模块</th><th>区域</th><th>类型</th><th>项目名称</th><th>推进员</th><th>投入金额</th><th>改善收益</th><th>完成时间</th><th>状态</th></tr></thead><tbody>";
    rows.forEach(function (r) {
      html += "<tr>" +
        "<td>" + r.row + "</td>" +
        "<td>" + esc(r.week || "—") + "</td>" +
        "<td>" + esc(r.module_name || "—") + "</td>" +
        "<td>" + esc(r.area_name || "—") + "</td>" +
        "<td>" + esc(r.project_type_name || "—") + "</td>" +
        "<td>" + esc(r.project_name || "—") + "</td>" +
        "<td>" + esc(r.promoter || "—") + "</td>" +
        "<td>" + esc(r.invest_amount || "—") + "</td>" +
        "<td>" + esc(r.benefit || "—") + "</td>" +
        "<td>" + esc(r.dateText || "—") + "</td>" +
        "<td" + (r.errors.length ? ' style="color:#b91c1c"' : "") + ">" + (r.errors.length ? esc(r.errors.join("；")) : "可导入") + "</td>" +
        "</tr>";
    });
    html += "</tbody>";
    $("#bulkTable").innerHTML = html;
    wrap.classList.remove("hidden");
    $("#bulkImportBtn").disabled = !valid.length;
    $("#bulkImportBtn").textContent = "确认导入 " + valid.length + " 条";
  }

  function resetBulkImport() {
    state.bulkRows = [];
    var input = $("#bulkFileInput");
    if (input) input.value = "";
    var wrap = $("#bulkPreviewWrap");
    var summary = $("#bulkSummary");
    var errorBox = $("#bulkErrorList");
    if (wrap) wrap.classList.add("hidden");
    if (summary) summary.classList.add("hidden");
    if (errorBox) errorBox.classList.add("hidden");
    var btn = $("#bulkImportBtn");
    if (btn) { btn.disabled = true; btn.textContent = "确认导入"; }
  }

  async function importBulkRows() {
    var branch = currentBranch();
    if (!branch) { toast("请先选择分厂", true); return; }
    var valid = (state.bulkRows || []).filter(function (r) { return !r.errors.length; });
    if (!valid.length) { toast("没有可导入的数据", true); return; }
    var btn = $("#bulkImportBtn");
    btn.disabled = true;
    btn.textContent = "导入中…";
    try {
      var payload = valid.map(function (r) {
        return {
          module_id: r.module_id,
          area_id: r.area_id,
          project_type_id: r.project_type_id,
          project_name: r.project_name,
          model_no: r.model_no,
          promoter: r.promoter,
          before_content: r.before_content,
          after_content: r.after_content,
          invest_amount: r.invest_amount || "",
          benefit: r.benefit || "",
          completed_at: r.completed_at
        };
      });
      var res = await sbRpc("submit_entries_bulk", { p_branch_id: Number(branch.id), p_rows: payload });
      toast("已导入 " + (res.inserted || valid.length) + " 条");
      valid.forEach(function (r) { if (r.promoter) rememberName(r.promoter); });
      resetBulkImport();
      await loadMonths();
      if (state.rankMode) loadRank();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = "确认导入 " + valid.length + " 条";
    }
  }

  // ---------------------------------------------------------------- ranking
  function loadRank() {
    if (state.rankMode === "week") {
      if (!state.rankWeek) return;
      api("api/ranking/weekly?week=" + encodeURIComponent(state.rankWeek)).then(function (data) {
        state.entries = data.items || [];
        renderRank(data.label);
      }).catch(function (err) { toast(err.message, true); });
    } else {
      var months = (state.selectedMonths.length ? state.selectedMonths.slice() : [monthStr(new Date())]).sort();
      var label;
      if (!state.selectedMonths.length) {
        label = months[0];
      } else if (months.length === 1) {
        label = months[0];
      } else {
        label = months[0] + " ~ " + months[months.length - 1] + "（" + months.length + " 个月）";
      }
      api("api/entries?months=" + encodeURIComponent(months.join(","))).then(function (data) {
        state.entries = data.items || [];
        renderRank(label);
      }).catch(function (err) { toast(err.message, true); });
    }
  }

  function renderRank(periodLabel) {
    var isWeek = state.rankMode === "week";
    $("#periodFilter").classList.toggle("hidden", !isWeek);
    $("#monthFilter").classList.toggle("hidden", isWeek);
    $("#genNoticeBtn").classList.toggle("hidden", !isWeek);
    $("#genExcellentBtn").classList.toggle("hidden", !isWeek);
    $("#periodPill").textContent = periodLabel || (isWeek ? state.rankWeek : "月度");
    if (!isWeek) renderMonthFilters();

    var branchId = state.rankBranch ? Number(state.rankBranch) : null;
    var branch = branchId ? state.branches.filter(function (b) { return b.id === branchId; })[0] : null;

    if (!branch) {
      $("#allView").classList.remove("hidden");
      $("#branchView").classList.add("hidden");
      renderAllView();
    } else {
      $("#allView").classList.add("hidden");
      $("#branchView").classList.remove("hidden");
      renderBranchView(branch, isWeek);
    }
    if (isWeek && branch) refreshSession();
    else stopSessionTimer();
  }

  function entriesOfBranch(name) {
    return state.entries.filter(function (e) { return e.branch_name === name; });
  }

  function topScoredEntries(items) {
    var scored = (items || []).filter(function (e) { return e.score_count > 0; }).slice().sort(function (a, b) {
      if (b.final_score !== a.final_score) return b.final_score - a.final_score;
      if (b.avg_score !== a.avg_score) return b.avg_score - a.avg_score;
      return b.score_count - a.score_count;
    });
    if (!scored.length) return [];
    var top = Number(scored[0].final_score);
    return scored.filter(function (e) { return Math.abs(Number(e.final_score) - top) < 0.000001; });
  }

  function countBy(list, key) {
    var map = {};
    list.forEach(function (e) {
      var k = e[key] || "未填写";
      map[k] = (map[k] || 0) + 1;
    });
    return Object.keys(map).map(function (k) { return { name: k, count: map[k] }; })
      .sort(function (a, b) { return b.count - a.count; });
  }

  // 模块计数：包含该分厂所有已维护模块，未提交的显示 0
  function moduleCounts(branch, items) {
    var names = ((branch && branch.modules) || []).map(function (m) { return m.name; });
    var counts = {};
    names.forEach(function (n) { counts[n] = 0; });
    items.forEach(function (e) {
      var n = e.module_name || "未填写";
      if (!(n in counts)) { counts[n] = 0; names.push(n); }
      counts[n] += 1;
    });
    return names.map(function (n) { return { name: n, count: counts[n] }; })
      .sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name, "zh"); });
  }

  function monthEntryMatches(e) {
    if (state.rankBranch && Number(e.branch_id) !== Number(state.rankBranch)) return false;
    var name = state.filterPromoter.trim();
    if (name && String(e.promoter || "").trim() !== name) return false;
    return true;
  }

  function monthFilteredEntries() {
    return (state.entries || []).filter(monthEntryMatches);
  }

  function renderMonthFilters() {
    if (state.rankMode !== "month") return;
    var line = $("#promoterFilterLine");
    if (line) line.classList.toggle("hidden", !state.rankBranch);
    if (!state.rankBranch) {
      state.filterPromoter = "";
      var box = $("#filterPromoter");
      if (box) box.value = "";
    }
    var seen = {};
    (state.entries || []).forEach(function (e) {
      if (e.promoter) seen[e.promoter] = true;
    });
    var list = $("#filterPromoterList");
    if (list) {
      list.innerHTML = Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, "zh"); })
        .map(function (p) { return '<option value="' + esc(p) + '"></option>'; }).join("");
    }
    var input = $("#filterPromoter");
    if (input && input.value !== state.filterPromoter) input.value = state.filterPromoter;
  }

  function renderMonthFilterResults() {
    if (state.rankMode !== "month" || state.rankBranch) return;
    var items = monthFilteredEntries();
    $("#monthFilterCount").textContent = items.length + " 项";
    $("#monthFilterResults").innerHTML = items.length
      ? items.map(function (e) { return entryCard(e, {}); }).join("")
      : '<div class="card empty">没有符合筛选条件的项目</div>';
  }

  function refreshMonthView() {
    if (state.rankMode !== "month") return;
    var branchId = state.rankBranch ? Number(state.rankBranch) : null;
    var branch = branchId ? state.branches.filter(function (b) { return b.id === branchId; })[0] : null;
    if (branch) renderBranchView(branch, false);
    else renderAllView();
  }

  function renderAllView() {
    // 分厂提交数量排行（排名 + 项目类型 + 模块占比 合并为一个板块）
    var rows = state.branches.map(function (b) {
      var items = entriesOfBranch(b.name);
      return {
        id: b.id,
        name: b.name,
        total: items.length,
        types: countBy(items, "project_type_name"),
        mods: moduleCounts(b, items)
      };
    }).sort(function (a, b) { return b.total - a.total; });

    function tags(arr) {
      return arr.length ? arr.map(function (x) {
        return '<span class="rank-tag">' + esc(x.name) + " <b>" + x.count + "</b></span>";
      }).join("") : '<span class="branch-note">暂无</span>';
    }

    $("#branchRank").innerHTML = rows.length ? rows.map(function (r, idx) {
      var cls = idx === 0 ? "top1" : idx === 1 ? "top2" : idx === 2 ? "top3" : "";
      return '<div class="rank-card ' + cls + '" data-branch-id="' + r.id + '" title="点击查看该分厂" style="cursor:pointer">' +
        '<div class="rank-no"><b>' + (idx + 1) + "</b><span>第" + (idx + 1) + "名</span></div>" +
        '<div class="rank-body">' +
          '<div class="rank-head"><span class="rank-branch">' + esc(r.name) + '</span><span class="rank-count">' + r.total + " 个</span></div>" +
          '<div class="rank-line"><span class="rank-line-label">项目类型</span>' + tags(r.types) + "</div>" +
          '<div class="rank-line"><span class="rank-line-label">模块占比</span>' + tags(r.mods) + "</div>" +
        "</div></div>";
    }).join("") : '<div class="card empty">当前周期暂无提交</div>';

    // 优秀改善项目：全平台只展示最高分的 1 个
    var isWeek = state.rankMode === "week";
    var prefix = isWeek
      ? "本周"
      : (state.selectedMonths.length === 0
        ? "本月"
        : (state.selectedMonths.length === 1 ? state.selectedMonths[0] : "所选时段"));
    $("#topSectionTitle").textContent = prefix + "优秀改善项目（各分厂第一名）";
    if (isWeek && state.session.active) {
      $("#branchTop").innerHTML = '<div class="card empty">评分进行中，评分结束后公布优秀项目和分数</div>';
    } else {
      var topItems = topScoredEntries(state.entries);
      $("#branchTop").innerHTML = topItems.length
        ? topItems.map(function (it) {
            return topProjectCard(it, prefix + "第 1 名" + (topItems.length > 1 ? "（并列）" : ""));
          }).join("")
        : '<div class="card empty">' + prefix + "暂无已评分项目</div>";
    }

    var showDetails = !isWeek && state.selectedMonths.length > 0;
    $("#monthFilterResultsWrap").classList.toggle("hidden", !showDetails);
    if (showDetails) renderMonthFilterResults();
  }

  function topProjectCard(it, badge) {
    return '<div class="top-entry-wrap">' +
      '<span class="top-entry-badge">' + esc(badge) + "</span>" +
      entryCard(it, {}) +
    "</div>";
  }

  function renderBranchView(branch, isWeek) {
    var items = entriesOfBranch(branch.name);
    $("#branchPill").textContent = branch.name;

    // 模块提交数量排名（包含未提交的模块，显示 0）
    var mods = moduleCounts(branch, items);
    var max = mods.length ? Math.max.apply(null, mods.map(function (r) { return r.count; })) : 0;
    $("#moduleRank").innerHTML = mods.length ? mods.map(function (r) {
      var w = max ? Math.round((r.count / max) * 100) : 0;
      return '<div class="pk-row"><div class="pk-name">' + esc(r.name) + "</div>" +
        '<div class="pk-bar"><div class="pk-fill" style="width:' + w + '%"></div></div>' +
        '<div class="pk-count">' + r.count + "</div></div>";
    }).join("") : '<div class="empty">暂无提交</div>';

    $("#scorePanel").classList.toggle("hidden", !isWeek);
    $("#scoreAdminPanel").classList.toggle("hidden", !isWeek);
    renderBranchEntries(branch, isWeek);
    if (isWeek) loadScorerStatus();
  }

  function renderBranchEntries(branch, isWeek) {
    var items = entriesOfBranch(branch.name);
    if (state.rankMode === "month") items = items.filter(monthEntryMatches);
    var hideScore = isWeek && state.session.active;
    if (hideScore) {
      items = items.slice().sort(function (a, b) {
        return String(a.created_at || "").localeCompare(String(b.created_at || "")) || a.id - b.id;
      });
    }
    $("#entryCountPill").textContent = items.length + " 项";
    var scoredCount = items.filter(function (e) { return !!state.scoredEntryIds[e.id]; }).length;
    $("#scoreProgress").textContent = "已打分 " + scoredCount + "/" + items.length;
    var currentWeek = weekKey(new Date());
    $("#branchEntries").innerHTML = items.length
      ? items.map(function (e) { return entryCard(e, { score: isWeek, photo: isWeek && e.week === currentWeek, hideScore: hideScore }); }).join("")
      : '<div class="card empty">' + (state.rankMode === "month" ? "没有符合筛选条件的项目" : "当前周期暂无改善项目") + "</div>";
  }

  function currentScorerName() {
    var input = $("#currentScorerInput");
    var v = input ? input.value.trim() : "";
    return v || localStorage.getItem("improvement_scorer") || lastName() || "";
  }

  function loadScorerStatus() {
    if (state.rankMode !== "week" || !state.rankBranch || !state.rankWeek) {
      state.scoredEntryIds = {};
      return;
    }
    var branchId = Number(state.rankBranch);
    var branch = state.branches.filter(function (b) { return b.id === branchId; })[0];
    if (!branch) return;
    var input = $("#currentScorerInput");
    var scorer = currentScorerName();
    if (input && !input.value && scorer) input.value = scorer;
    if (!scorer) {
      state.scoredEntryIds = {};
      renderBranchEntries(branch, true);
      return;
    }
    api("api/scorer-status?branch=" + branchId + "&week=" + encodeURIComponent(state.rankWeek) + "&scorer=" + encodeURIComponent(scorer))
      .then(function (data) {
        var map = {};
        (data.entry_ids || []).forEach(function (id) { map[id] = true; });
        state.scoredEntryIds = map;
        var b = state.branches.filter(function (x) { return String(x.id) === String(state.rankBranch); })[0];
        if (b) renderBranchEntries(b, true);
      })
      .catch(function () {});
  }

  function photoGroups(it) {
    var html = "";
    if (it.before_photos && it.before_photos.length) {
      html += '<div class="photo-group-label">改善前</div><div class="entry-photos">' +
        it.before_photos.map(function (u) {
          var src = esc(mediaUrl(u));
          return '<div class="ph"><img src="' + src + '" data-view="' + src + '" alt="改善前" /><span>改善前</span></div>';
        }).join("") + "</div>";
    }
    if (it.after_photos && it.after_photos.length) {
      html += '<div class="photo-group-label">改善后</div><div class="entry-photos">' +
        it.after_photos.map(function (u) {
          var src = esc(mediaUrl(u));
          return '<div class="ph"><img src="' + src + '" data-view="' + src + '" alt="改善后" /><span>改善后</span></div>';
        }).join("") + "</div>";
    }
    return html ? '<div class="photo-groups">' + html + "</div>" : "";
  }

  function entryCard(it, opts) {
    opts = opts || {};
    var meta = [it.branch_name, it.project_type_name, it.module_name, it.area_name]
      .filter(function (x) { return x; }).map(esc).join(" / ");
    var modelLine = it.model_no ? '<div class="entry-sub">改善对象：' + esc(it.model_no) + "</div>" : "";
    var gainLine = (it.invest_amount || it.benefit)
      ? '<div class="entry-sub">' + (it.invest_amount ? "投入金额：" + esc(it.invest_amount) : "") +
        (it.invest_amount && it.benefit ? " · " : "") +
        (it.benefit ? "改善收益：" + esc(it.benefit) : "") + "</div>"
      : "";
    var promoterLine = it.promoter ? " · 推进员 " + esc(it.promoter) : "";
    var scorerList = "";
    var scored = !!state.scoredEntryIds[it.id];
    var action = opts.score
      ? '<button class="score-btn' + (scored ? " rescore" : "") + '" data-score="' + it.id + '">' + (scored ? "重打" : "打分") + "</button>"
      : "";
    var baBtn = '<button class="ba-btn" data-ba="' + it.id + '">导出BA</button>';
    var photoBtn = opts.photo
      ? '<button class="ghost-btn" data-photo-entry="' + it.id + '">补录照片</button>'
      : "";
    var scoreBlock = opts.hideScore
      ? '<div class="entry-score"><b>—</b><small>评分中</small></div>'
      : '<div class="entry-score"><b>' + (it.score_count > 0 ? it.final_score.toFixed(1) : "—") + "</b><small>" + (it.score_count > 0 ? "最终分 · " + it.score_count + " 人评分" : "未评分") + "</small></div>";
    return '<div class="entry' + (opts.compact ? " compact" : "") + '">' +
      '<div class="entry-head">' +
        '<div><div class="entry-person">' + esc(it.project_name) + "</div>" +
        '<div class="entry-sub">' + meta + promoterLine + "</div></div>" +
        scoreBlock +
      "</div>" +
      '<div class="entry-content"><span class="desc-tag before">改善前</span>' + esc(it.before_content) + "</div>" +
      '<div class="entry-content"><span class="desc-tag after">改善后</span>' + esc(it.after_content) + "</div>" +
      modelLine + gainLine + photoGroups(it) +
      '<div class="entry-actions">' + baBtn + photoBtn + action + "</div>" +
    "</div>";
  }

  // ---------------------------------------------------------------- scoring session
  function stopSessionTimer() {
    if (state.sessionTimer) { clearInterval(state.sessionTimer); state.sessionTimer = null; }
  }

  function refreshSession() {
    var branchId = Number(state.rankBranch);
    if (!branchId || !state.rankWeek) { $("#sessionText").textContent = "请选择分厂"; return; }
    api("api/scoring/status?branch=" + branchId + "&week=" + encodeURIComponent(state.rankWeek))
      .then(function (s) {
        state.session = { active: !!s.active, remaining: s.remaining_seconds || 0, expiresAt: s.expires_at };
        renderSession();
        startSessionTimer();
      }).catch(function () {});
  }

  function startSessionTimer() {
    stopSessionTimer();
    if (!state.session.active) return;
    state.sessionTimer = setInterval(function () {
      state.session.remaining -= 1;
      if (state.session.remaining <= 0) {
        state.session.active = false;
        state.session.remaining = 0;
        stopSessionTimer();
        renderSession();
        loadRank();
      } else {
        renderSession();
      }
    }, 1000);
  }

  function fmtRemain(sec) {
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? "0" + m : m) + ":" + (s < 10 ? "0" + s : s);
  }

  function renderSession() {
    var el = $("#sessionText");
    var btn = $("#startScoreBtn");
    var cd = $("#scoreCountdown");
    $("#endScoreBtn").classList.toggle("hidden", !state.session.active);
    if (state.session.active) {
      el.className = "active";
      el.textContent = "评分进行中";
      if (cd) {
        cd.textContent = "倒计时 " + fmtRemain(state.session.remaining);
        cd.classList.remove("hidden");
      }
      btn.textContent = "重新开始（1小时）";
    } else {
      el.className = "";
      el.textContent = "评分未开始";
      if (cd) {
        cd.textContent = "";
        cd.classList.add("hidden");
      }
      btn.textContent = "开始评分（1小时）";
    }
    if (state.sessionShownActive !== !!state.session.active) {
      state.sessionShownActive = !!state.session.active;
      var branch = state.branches.filter(function (b) { return String(b.id) === String(state.rankBranch); })[0];
      if (branch && state.rankMode === "week") renderBranchEntries(branch, true);
    }
  }

  function promptKey(message, title) {
    return new Promise(function (resolve) {
      keyResolver = resolve;
      $("#keyTitle").textContent = title || "输入管理密钥";
      $("#keyHint").textContent = message || "";
      $("#keyInput").value = "";
      $("#keyModal").classList.remove("hidden");
      setTimeout(function () { $("#keyInput").focus(); }, 50);
    });
  }

  function closeKey(value) {
    $("#keyModal").classList.add("hidden");
    if (keyResolver) {
      var fn = keyResolver;
      keyResolver = null;
      fn(value == null ? null : value);
    }
  }

  function startScoring() {
    var branchId = Number(state.rankBranch);
    if (!branchId || !state.rankWeek) { toast("请先选择分厂和周期", true); return; }
    promptKey("请输入管理密钥以开启评分（1 小时内可打分）").then(function (key) {
      if (!key) return;
      return sbRpc("start_scoring_60", {
        p_key: key,
        p_branch_id: branchId,
        p_week: state.rankWeek
      }).then(function (res) {
        state.session = { active: true, remaining: res.remaining_seconds || 3600, expiresAt: res.expires_at };
        renderSession();
        startSessionTimer();
        toast("评分已开启，1 小时内可打分");
      });
    }).catch(function (err) { toast(err.message, true); });
  }

  function endScoring() {
    var branchId = Number(state.rankBranch);
    if (!branchId || !state.rankWeek) { toast("请先选择分厂和周期", true); return; }
    promptKey("请输入管理密钥以结束评分").then(function (key) {
      if (!key) return;
      return api("api/admin/end-scoring", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Key": key },
        body: { branchId: branchId, week: state.rankWeek }
      }).then(function () {
        toast("评分已结束");
        state.session = { active: false, remaining: 0, expiresAt: null };
        renderSession();
        loadRank();
      });
    }).catch(function (err) { toast(err.message, true); });
  }

  // ---------------------------------------------------------------- stars
  function buildStars() {
    $("#starRow").innerHTML = [0, 1, 2, 3, 4].map(function (i) {
      return '<span class="star" data-star="' + i + '"><span class="base">★</span><span class="fill"></span></span>';
    }).join("");
  }

  function renderStars() {
    var pts = state.scorePoints;
    $all(".star", $("#starRow")).forEach(function (el, i) {
      var fill = Math.max(0, Math.min(2, pts - i * 2));
      el.querySelector(".fill").style.width = (fill * 50) + "%";
    });
    $("#starPoints").textContent = pts;
  }

  function openScore(entryId) {
    if (!state.session.active) { toast("请先点击「开始评分」（需密钥）", true); return; }
    var entry = state.entries.filter(function (x) { return x.id === entryId; })[0];
    if (!entry) return;
    state.scoreEntryId = entryId;
    state.scorePoints = 0;
    $("#scoreModalTitle").textContent = state.scoredEntryIds[entryId] ? "重新打分" : "给改善项目打分";
    $("#scoreTarget").innerHTML = '<b>' + esc(entry.project_name) + "</b>" +
      '<div style="margin-top:4px">' + esc(entry.branch_name) + " / " + esc(entry.module_name) + " / " + esc(entry.area_name) + "</div>";
    $("#scorerInput").value = currentScorerName() || localStorage.getItem("improvement_scorer") || lastName() || "";
    renderStars();
    $("#scoreModal").classList.remove("hidden");
  }

  function closeScore() {
    $("#scoreModal").classList.add("hidden");
    state.scoreEntryId = null;
  }

  function saveScore() {
    var scorer = $("#scorerInput").value.trim();
    if (!scorer) { toast("请填写打分人姓名", true); return; }
    if (!state.session.active) { toast("评分窗口已结束", true); return; }
    var entryId = state.scoreEntryId;
    localStorage.setItem("improvement_scorer", scorer);
    rememberName(scorer);
    api("api/scores", {
      method: "POST",
      body: { entryId: entryId, scorer: scorer, score: state.scorePoints }
    }).then(function () {
      state.scoredEntryIds[entryId] = true;
      var input = $("#currentScorerInput");
      if (input) input.value = scorer;
      toast("打分成功：" + state.scorePoints + " 分");
      closeScore();
      loadRank();
    }).catch(function (err) { toast(err.message, true); });
  }

  // ---------------------------------------------------------------- detail
  function stopDetailTimer() {
    if (state.detailTimer) {
      clearInterval(state.detailTimer);
      state.detailTimer = null;
    }
  }

  function openDetail(keyOverride) {
    var branchId = Number(state.rankBranch);
    if (!branchId) return;
    var key = (typeof keyOverride === "string" && keyOverride) ? keyOverride : "";
    if (!key) {
      promptKey("请输入管理密钥以查看打分明细").then(function (k) { if (k) openDetail(k); });
      return;
    }
    state.detailKey = key;
    state.detailBranchId = branchId;
    state.detailWeek = state.rankWeek;
    $("#detailModal").classList.remove("hidden");
    loadDetailData();
    stopDetailTimer();
    state.detailTimer = setInterval(function () {
      if ($("#detailModal").classList.contains("hidden")) {
        stopDetailTimer();
        return;
      }
      loadDetailData();
    }, 5000);
  }

  function loadDetailData() {
    var branchId = Number(state.detailBranchId);
    var week = state.detailWeek;
    var key = state.detailKey;
    if (!branchId || !key) return;
    var url = "api/scores?branch=" + branchId;
    if (state.rankMode === "week") url += "&week=" + encodeURIComponent(week);
    api(url, { headers: { "X-Admin-Key": key } }).then(function (data) {
      if (state.session.active && state.rankMode === "week") renderScoreProgressDetail(data);
      else renderFinalDetail(data);
    }).catch(function (err) { toast(err.message, true); });
  }

  function renderScoreProgressDetail(data) {
    var items = data.items || [];
    var finals = data.finals || [];
    var branch = state.branches.filter(function (b) { return String(b.id) === String(state.detailBranchId); })[0];
    var branchItems = branch ? entriesOfBranch(branch.name) : [];
    var projectList = finals.length
      ? finals.map(function (f) { return { id: f.id, name: f.project_name }; })
      : branchItems.map(function (e) { return { id: e.id, name: e.project_name }; });
    var total = projectList.length;
    var counts = {};
    items.forEach(function (r) { counts[r.scorer] = (counts[r.scorer] || 0) + 1; });
    var scorers = Object.keys(counts).sort(function (a, b) { return a.localeCompare(b, "zh"); });
    var html = '<div class="detail-subtitle">评分进度（实时）</div>' +
      '<p class="hint" style="text-align:left;margin:4px 0 8px">评分进行中，仅显示打分进度，不显示分数；每 5 秒自动刷新。</p>';
    if (!scorers.length) {
      html += '<div class="detail-empty">暂无打分记录</div>';
    } else {
      html += '<div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">';
      scorers.forEach(function (s) {
        html += '<span class="rank-tag">' + esc(s) + " <b>" + counts[s] + "/" + total + "</b></span>";
      });
      html += "</div>";
      html += '<table class="detail-table"><thead><tr><th>项目</th>' +
        scorers.map(function (s) { return "<th>" + esc(s) + "</th>"; }).join("") +
        "</tr></thead><tbody>";
      projectList.forEach(function (p) {
        html += '<tr><td class="detail-project">' + esc(p.name) + "</td>";
        scorers.forEach(function (s) {
          var has = items.some(function (r) { return String(r.entry_id) === String(p.id) && r.scorer === s; });
          html += '<td style="text-align:center">' + (has ? "✓" : "—") + "</td>";
        });
        html += "</tr>";
      });
      html += "</tbody></table>";
    }
    $("#detailBody").innerHTML = html;
  }

  function renderFinalDetail(data) {
    var items = data.items || [];
    var finals = data.finals || [];
    var mainScorer = data.main_scorer || "";
    var body = $("#detailBody");
    var scorers = [];
    items.forEach(function (r) { if (scorers.indexOf(r.scorer) === -1) scorers.push(r.scorer); });
    if (mainScorer && scorers.indexOf(mainScorer) === -1) scorers.push(mainScorer);
    var opts = '<option value="">不设置（全员平均）</option>' + scorers.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === mainScorer ? " selected" : "") + ">" + esc(s) + "</option>";
    }).join("");
    var html = '<div class="detail-config">' +
      '<div class="detail-config-label">主评分人（占 50%，其他评分人平均占 50%；不设置则全员平均）</div>' +
      '<div class="detail-config-row"><select id="mainScorerSelect">' + opts + "</select>" +
      '<button type="button" class="ghost-btn" id="saveMainScorerBtn">保存</button></div>' +
      "</div>";
    if (!items.length) {
      html += '<div class="detail-empty">暂无打分记录</div>';
    } else {
      var groups = {};
      var order = [];
      items.forEach(function (r) {
        if (!groups[r.entry_id]) { groups[r.entry_id] = { name: r.project_name, rows: [] }; order.push(r.entry_id); }
        groups[r.entry_id].rows.push(r);
      });
      html += '<div class="detail-subtitle">各评分人分数</div>';
      html += '<table class="detail-table"><thead><tr><th>项目</th><th>打分人</th><th>分数</th></tr></thead><tbody>';
      order.forEach(function (id) {
        var g = groups[id];
        g.rows.forEach(function (r, i) {
          html += "<tr>" +
            (i === 0 ? '<td class="detail-project" rowspan="' + g.rows.length + '">' + esc(g.name) + "</td>" : "") +
            "<td>" + esc(r.scorer) + (r.scorer === mainScorer ? "（主评）" : "") + "</td><td>" + r.score + " 分</td></tr>";
        });
      });
      html += "</tbody></table>";
    }
    if (finals.length) {
      html += '<div class="detail-subtitle">最终得分</div>';
      html += '<table class="detail-table"><thead><tr><th>项目</th><th>最终得分</th><th>平均分</th><th>评分人数</th></tr></thead><tbody>';
      finals.forEach(function (f) {
        var has = Number(f.score_count) > 0;
        var fs = has ? Number(f.final_score).toFixed(2) : "—";
        var av = has ? Number(f.avg_score).toFixed(2) : "—";
        html += "<tr><td>" + esc(f.project_name) + "</td><td><b>" + fs + "</b></td><td>" + av + "</td><td>" + (f.score_count || 0) + "</td></tr>";
      });
      html += "</tbody></table>";
    }
    body.innerHTML = html;
    var save = $("#saveMainScorerBtn");
    if (save) save.addEventListener("click", function () {
      var v = $("#mainScorerSelect").value;
      api("api/admin/main-scorer", {
        method: "POST",
        headers: { "X-Admin-Key": state.detailKey },
        body: { branchId: Number(state.detailBranchId), week: state.detailWeek, mainScorer: v }
      }).then(function () {
        toast("主评分人已保存");
        loadRank();
        loadDetailData();
      }).catch(function (err) { toast(err.message, true); });
    });
  }

  // ---------------------------------------------------------------- admin
  function adminLogin(silent) {
    var key = $("#adminKeyInput").value.trim() || state.adminKey;
    if (!key) { toast("请输入管理密钥", true); return; }
    api("api/admin/login", { method: "POST", body: { key: key } }).then(function (res) {
      state.adminKey = key;
      state.adminRole = (res && res.role) || "factory";
      state.adminBranchId = (res && res.branch_id) || null;
      state.adminBranchName = (res && res.branch_name) || "";
      sessionStorage.setItem("improvement_admin_key", key);
      $("#adminGate").classList.add("hidden");
      $("#adminPanel").classList.remove("hidden");
      toast(state.adminRole === "factory" ? "已进入工厂管理模式" : ("已进入 " + state.adminBranchName + " 管理模式"));
      applyAdminRoleUI();
      loadAdminData();
      if (state.adminRole === "factory") runRetention();
    }).catch(function (err) {
      if (!silent) toast(err.message, true);
      state.adminKey = "";
      sessionStorage.removeItem("improvement_admin_key");
    });
  }

  function adminLogout() {
    state.adminKey = "";
    state.adminRole = "";
    state.adminBranchId = null;
    state.adminBranchName = "";
    sessionStorage.removeItem("improvement_admin_key");
    $("#adminKeyInput").value = "";
    $("#adminGate").classList.remove("hidden");
    $("#adminPanel").classList.add("hidden");
    toast("已退出管理");
  }

  function loadAdminData() {
    var wk = state.adminWeek
      ? Promise.resolve({ week: state.adminWeek })
      : api("api/current-week");
    wk.then(function (cw) {
      state.adminWeek = cw.week;
      return Promise.all([
        api("api/bootstrap"),
        api("api/entries?week=" + encodeURIComponent(cw.week))
      ]);
    }).then(function (results) {
      state.projectTypes = results[0].projectTypes || [];
      state.branches = results[0].branches || [];
      var items = results[1].items || [];
      if (state.adminRole === "branch") {
        items = items.filter(function (e) {
          return e.branch_id === state.adminBranchId || e.branch_name === state.adminBranchName;
        });
      }
      state.adminEntries = items;
      populateProjectTypes();
      populateBranches();
      populateBranchFilter();
      renderTypeChips();
      renderAdminBranches();
      renderAdminEntries(state.adminEntries);
      renderBranchKeys();
      renderNoticeTemplateBranches();
      loadNoticeTemplate();
      applyAdminRoleUI();
    }).catch(function (err) { toast(err.message, true); });
  }

  function renderTypeChips() {
    var wrap = $("#typeChips");
    wrap.innerHTML = state.projectTypes.length ? state.projectTypes.map(function (t) {
      return '<span class="chip">' + esc(t.name) + '<button data-del-type="' + t.id + '">✕</button></span>';
    }).join("") : '<span class="pk-sub">暂无项目类型</span>';
  }

  function renderAdminBranches() {
    if (!state.adminKey) return;
    var wrap = $("#branchList");
    var list = state.branches;
    if (state.adminRole === "branch") {
      list = list.filter(function (b) { return b.id === state.adminBranchId; });
    }
    if (!list.length) {
      wrap.innerHTML = '<div class="card empty">没有可维护的分厂</div>';
      return;
    }
    wrap.innerHTML = list.map(function (b) {
      var moduleChips = b.modules.map(function (m) {
        return '<span class="chip">' + esc(m.name) + '<button data-del-module="' + m.id + '">✕</button></span>';
      }).join("") || '<span class="pk-sub">暂无模块</span>';
      var areaChips = b.areas.map(function (a) {
        return '<span class="chip">' + esc(a.name) + '<button data-del-area="' + a.id + '">✕</button></span>';
      }).join("") || '<span class="pk-sub">暂无改善区域</span>';
      var deleteBranch = state.adminRole === "factory"
        ? '<button class="link-danger" data-del-branch="' + b.id + '">删除分厂</button>'
        : "";
      return '<div class="branch-card" data-branch="' + b.id + '">' +
        '<div class="branch-head"><h3>' + esc(b.name) + "</h3>" + deleteBranch + "</div>" +
        '<div class="sub-label">模块（改善人所属模块）</div><div class="chips">' + moduleChips + "</div>" +
        '<div class="inline-form"><input type="text" class="new-module" placeholder="新增模块" maxlength="20" />' +
        '<button class="ghost-btn" data-add-module="' + b.id + '">添加模块</button></div>' +
        '<div class="sub-label">改善区域</div><div class="chips">' + areaChips + "</div>" +
        '<div class="inline-form"><input type="text" class="new-area" placeholder="新增改善区域" maxlength="20" />' +
        '<button class="ghost-btn" data-add-area="' + b.id + '">添加区域</button></div>' +
      "</div>";
    }).join("");
  }

  function applyAdminRoleUI() {
    var factory = state.adminRole === "factory";
    var el = $("#typeAdminSection");
    if (el) el.classList.toggle("hidden", !factory);
    el = $("#branchKeysSection");
    if (el) el.classList.toggle("hidden", !factory);
    el = $("#factoryKeySection");
    if (el) el.classList.toggle("hidden", !factory);
    el = $("#addBranchBtn");
    if (el) el.classList.toggle("hidden", !factory);
    var id = $("#adminIdentity");
    if (id) id.textContent = factory ? "当前身份：苏州工厂（全局管理）" : ("当前身份：" + (state.adminBranchName || "分厂") + "（只能维护本分厂）");
    var hint = $("#adminHint");
    if (hint) hint.textContent = factory
      ? "工厂可维护全部分厂、项目类型和分厂密码。"
      : "本分厂可维护模块/改善区域、本周项目；评分开始/明细请到「榜单 → 周度 → 本分厂」操作。";
  }

  function renderBranchKeys() {
    var wrap = $("#branchKeyList");
    if (!wrap) return;
    if (state.adminRole !== "factory") { wrap.innerHTML = ""; return; }
    api("api/admin/branch-key-status", { headers: { "X-Admin-Key": state.adminKey } }).then(function (data) {
      var items = data.items || [];
      wrap.innerHTML = items.length ? items.map(function (b) {
        return '<div class="branch-card"><div class="branch-head"><h3>' + esc(b.branch_name) + '</h3>' +
          '<span class="pill">' + (b.has_key ? "已设置密码" : "未设置") + "</span></div>" +
          '<div class="inline-form"><input type="password" class="branch-key-input" placeholder="输入新密码（至少4位）" />' +
          '<button class="ghost-btn" data-set-branch-key="' + b.branch_id + '">保存密码</button></div></div>';
      }).join("") : '<div class="card empty">暂无分厂</div>';
    }).catch(function (err) { toast(err.message, true); });
  }

  function noticeTemplateBranchId() {
    if (state.adminRole === "branch") return Number(state.adminBranchId) || null;
    var sel = $("#noticeBranchSelect");
    return sel && sel.value ? Number(sel.value) : null;
  }

  function renderNoticeTemplateBranches() {
    var wrap = $("#noticeBranchWrap");
    var label = $("#noticeBranchLabel");
    var sel = $("#noticeBranchSelect");
    if (!wrap || !sel) return;
    if (state.adminRole === "branch") {
      wrap.classList.add("hidden");
      if (label) {
        label.classList.remove("hidden");
        label.textContent = "当前分厂：" + (state.adminBranchName || "");
      }
      return;
    }
    wrap.classList.remove("hidden");
    if (label) label.classList.add("hidden");
    var current = sel.value;
    sel.innerHTML = state.branches.map(function (b) {
      return '<option value="' + b.id + '">' + esc(b.name) + "</option>";
    }).join("");
    if (current) sel.value = current;
  }

  async function loadNoticeTemplate() {
    var id = noticeTemplateBranchId();
    if (!id) return;
    var weekdayInput = $("#noticeWeekdayInput");
    var timeInput = $("#noticeTimeInput");
    var peopleInput = $("#noticeParticipantsInput");
    var footerInput = $("#noticeFooterInput");
    if (!weekdayInput || !timeInput || !peopleInput || !footerInput) return;
    weekdayInput.value = String(DEFAULT_NOTICE_WEEKDAY);
    timeInput.value = DEFAULT_NOTICE_TIME;
    peopleInput.value = DEFAULT_NOTICE_PEOPLE;
    footerInput.value = DEFAULT_NOTICE_FOOTER;
    try {
      var cfg = await sbRpc("get_notice_settings", { p_branch_id: Number(id) });
      if (cfg) {
        weekdayInput.value = String(Number(cfg.accept_weekday) || DEFAULT_NOTICE_WEEKDAY);
        timeInput.value = cfg.accept_time || DEFAULT_NOTICE_TIME;
        peopleInput.value = cfg.participants || DEFAULT_NOTICE_PEOPLE;
        footerInput.value = cfg.footer != null ? cfg.footer : DEFAULT_NOTICE_FOOTER;
      }
    } catch (e) {}
  }

  async function saveNoticeTemplate() {
    var id = noticeTemplateBranchId();
    if (!id) { toast("请选择分厂", true); return; }
    if (!state.adminKey) { toast("请重新登录管理", true); return; }
    var btn = $("#saveNoticeTemplate");
    btn.disabled = true;
    try {
      await sbRpc("admin_set_notice_settings_v2", {
        p_key: state.adminKey,
        p_branch_id: Number(id),
        p_accept_time: $("#noticeTimeInput").value.trim(),
        p_accept_weekday: Number($("#noticeWeekdayInput").value) || DEFAULT_NOTICE_WEEKDAY,
        p_participants: $("#noticeParticipantsInput").value.trim(),
        p_footer: $("#noticeFooterInput").value
      });
      toast("验收通知设置已保存");
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  function resetNoticeTemplate() {
    $("#noticeWeekdayInput").value = String(DEFAULT_NOTICE_WEEKDAY);
    $("#noticeTimeInput").value = DEFAULT_NOTICE_TIME;
    $("#noticeParticipantsInput").value = DEFAULT_NOTICE_PEOPLE;
    $("#noticeFooterInput").value = DEFAULT_NOTICE_FOOTER;
    toast("已恢复默认，点保存生效");
  }

  function renderAdminEntries(items) {
    $("#adminEntryCount").textContent = items.length + " 项";
    var wrap = $("#adminEntryList");
    wrap.innerHTML = items.length ? items.map(function (it) {
      return entryCard(it, { compact: true }).replace(
        '<div class="entry-actions">',
        '<div class="entry-actions">' +
          '<button class="score-btn" data-photo-entry="' + it.id + '">补录照片</button>' +
          '<button class="score-btn" data-edit-entry="' + it.id + '">修改</button>' +
          '<button class="link-danger" data-del-entry="' + it.id + '">删除</button>'
      );
    }).join("") : '<div class="card empty">本周暂无改善项目</div>';
  }

  function openPhotoEdit(entryId) {
    var entry = (state.adminEntries || []).filter(function (e) { return e.id === Number(entryId); })[0] ||
      (state.entries || []).filter(function (e) { return e.id === Number(entryId); })[0];
    if (!entry) { toast("项目不存在，请刷新", true); return; }
    openPhotoEditWithKey(entry, state.adminKey || "");
  }

  function openPhotoEditWithKey(entry, key) {
    state.photoKey = key || "";
    state.photoPublic = !state.photoKey;
    state.photoEdit = { entry: entry, before: [], after: [] };
    $("#photoEditProject").textContent = entry.project_name + "（" + entry.branch_name + "）";
    renderPhotoEdit();
    $("#photoEditModal").classList.remove("hidden");
  }

  function renderPhotoEdit() {
    var entry = state.photoEdit.entry || {};
    ["before", "after"].forEach(function (group) {
      var existing = entry[group + "_photos"] || [];
      var added = state.photoEdit[group] || [];
      var html = existing.map(function (url) {
        var safe = esc(url);
        return '<div class="thumb"><img src="' + safe + '" data-view="' + safe + '" alt="照片" /></div>';
      }).join("");
      html += added.map(function (url, i) {
        var safe = esc(url);
        return '<div class="thumb"><img src="' + safe + '" data-view="' + safe + '" alt="照片" />' +
          '<button type="button" class="del" data-photo-del="' + group + '" data-photo-index="' + i + '">✕</button></div>';
      }).join("");
      $("#photo" + (group === "before" ? "Before" : "After") + "List").innerHTML = html;
    });
  }

  function addPhotoEdit(group, files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var entry = state.photoEdit.entry || {};
    var existing = (entry[group + "_photos"] || []).length;
    var room = MAX_PHOTOS - existing - state.photoEdit[group].length;
    if (room <= 0) { toast("该组照片已满 4 张", true); return; }
    list = list.slice(0, room);
    Promise.all(list.map(compressImage)).then(function (urls) {
      state.photoEdit[group] = state.photoEdit[group].concat(urls);
      renderPhotoEdit();
      if (files.length > room) toast("已保留前 " + room + " 张", true);
    }).catch(function () { toast("图片处理失败，请重试", true); });
  }

  function savePhotoEdit() {
    var entry = state.photoEdit.entry;
    if (!entry) return;
    var before = state.photoEdit.before.slice();
    var after = state.photoEdit.after.slice();
    if (!before.length && !after.length) { toast("没有新增照片", true); return; }
    var key = state.photoKey || state.adminKey;
    if (!key && !state.photoPublic) { toast("请重新输入管理密钥", true); return; }
    var btn = $("#savePhotoEdit");
    btn.disabled = true;
    btn.textContent = "上传中…";
    Promise.all([
      Promise.all(before.map(function (u) { return uploadPhoto(u, "before"); })),
      Promise.all(after.map(function (u) { return uploadPhoto(u, "after"); }))
    ]).then(function (urls) {
      if (state.photoPublic) {
        return sbRpc("append_entry_photos_public", {
          p_entry_id: entry.id,
          p_before_photos: urls[0],
          p_after_photos: urls[1]
        });
      }
      return sbRpc("append_entry_photos", {
        p_key: key,
        p_entry_id: entry.id,
        p_before_photos: urls[0],
        p_after_photos: urls[1]
      });
    }).then(function () {
      toast("照片已补录");
      $("#photoEditModal").classList.add("hidden");
      state.photoEdit = { entry: null, before: [], after: [] };
      state.photoKey = "";
      state.photoPublic = false;
      if (state.adminKey) loadAdminData();
      if (state.rankMode) loadRank();
    }).catch(function (err) {
      toast(err.message, true);
    }).then(function () {
      btn.disabled = false;
      btn.textContent = "保存照片";
    });
  }

  function closeEdit() {
    $("#editModal").classList.add("hidden");
    state.editEntry = null;
  }

  function openEdit(id) {
    var it = state.adminEntries.filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    var branch = state.branches.filter(function (b) {
      return (it.branch_id && b.id === it.branch_id) || b.name === it.branch_name;
    })[0];
    if (!branch) { toast("所属分厂已删除，无法修改", true); return; }
    state.editEntry = it;
    $("#editProjectName").value = it.project_name || "";
    $("#editModelNo").value = it.model_no || "";
    $("#editBefore").value = it.before_content || "";
    $("#editAfter").value = it.after_content || "";
    $("#editPromoter").value = it.promoter || "";
    $("#editProjectType").innerHTML = state.projectTypes.map(function (t) {
      return '<option value="' + t.id + '">' + esc(t.name) + "</option>";
    }).join("");
    $("#editProjectType").value = it.project_type_id || "";
    $("#editModule").innerHTML = branch.modules.map(function (m) {
      return '<option value="' + m.id + '">' + esc(m.name) + "</option>";
    }).join("");
    $("#editModule").value = it.module_id || "";
    $("#editArea").innerHTML = branch.areas.map(function (a) {
      return '<option value="' + a.id + '">' + esc(a.name) + "</option>";
    }).join("");
    $("#editArea").value = it.area_id || "";
    $("#editModal").classList.remove("hidden");
  }

  function saveEdit() {
    var it = state.editEntry;
    if (!it) return;
    var payload = {
      kind: "entry", action: "update", id: it.id,
      projectName: $("#editProjectName").value.trim(),
      projectTypeId: Number($("#editProjectType").value),
      moduleId: Number($("#editModule").value),
      areaId: Number($("#editArea").value),
      modelNo: $("#editModelNo").value.trim(),
      beforeContent: $("#editBefore").value.trim(),
      afterContent: $("#editAfter").value.trim(),
      promoter: $("#editPromoter").value.trim()
    };
    if (!payload.projectTypeId || !payload.moduleId || !payload.areaId) {
      toast("项目类型/模块/改善区域不能为空", true);
      return;
    }
    if (!payload.projectName || !payload.beforeContent || !payload.afterContent) {
      toast("项目名称、改善前/后描述不能为空", true);
      return;
    }
    adminPost(payload).then(function () {
      toast("已保存修改");
      closeEdit();
      loadAdminData();
      loadRank();
    }).catch(function (err) { toast(err.message, true); });
  }

  function adminPost(body) {
    return api("api/admin/data", { method: "POST", admin: true, body: body });
  }

  function addBranch() {
    var name = window.prompt("请输入新分厂名称");
    if (!name || !name.trim()) return;
    adminPost({ kind: "branch", action: "create", name: name.trim() })
      .then(function () { toast("已新增分厂"); loadAdminData(); })
      .catch(function (err) { toast(err.message, true); });
  }

  function cnNum(n) {
    var a = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    return a[n] || String(n);
  }

  var DEFAULT_NOTICE_TIME = "下午15:00";
  var DEFAULT_NOTICE_PEOPLE = "厂长 各主管 IE";
  var DEFAULT_NOTICE_FOOTER = "改善无大小，付诸于行动，落实于现场。";
  var DEFAULT_NOTICE_WEEKDAY = 4;
  var WEEKDAY_NAMES = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

  async function buildNoticeText() {
    var branch = state.branches.filter(function (b) { return String(b.id) === String(state.rankBranch); })[0];
    var wk = state.weeks.filter(function (w) { return w.key === state.rankWeek; })[0];
    if (!branch || !wk) return "";
    var items = entriesOfBranch(branch.name).slice().sort(function (a, b) {
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });
    var acceptTime = DEFAULT_NOTICE_TIME;
    var participants = DEFAULT_NOTICE_PEOPLE;
    var footer = DEFAULT_NOTICE_FOOTER;
    var acceptWeekday = DEFAULT_NOTICE_WEEKDAY;
    try {
      var cfg = await sbRpc("get_notice_settings", { p_branch_id: Number(branch.id) });
      if (cfg) {
        acceptTime = cfg.accept_time || acceptTime;
        participants = cfg.participants || participants;
        footer = cfg.footer != null ? cfg.footer : footer;
        acceptWeekday = Number(cfg.accept_weekday || acceptWeekday);
      }
    } catch (e) {}
    if (!(acceptWeekday >= 1 && acceptWeekday <= 7)) acceptWeekday = DEFAULT_NOTICE_WEEKDAY;
    var start = new Date(wk.key + "T00:00:00");
    var offset = acceptWeekday === 5 ? 7 : (acceptWeekday - 5 + 7) % 7;
    var acceptDate = new Date(start.getTime() + offset * 86400000);
    var weekdayName = WEEKDAY_NAMES[acceptWeekday];
    var shortName = branch.name.replace(/分厂$/, "");
    var lines = [];
    lines.push("【主题】" + wk.endMonth + "月第" + cnNum(wk.no) + "周" + shortName + "331改善（内部)验收");
    lines.push("【时间】" + (acceptDate.getMonth() + 1) + "月" + acceptDate.getDate() + "日" + acceptTime + "（" + weekdayName + "）");
    lines.push("【参与人员】 " + participants);
    lines.push("【项目清单】：共" + items.length + "项 ");
    items.forEach(function (e, i) {
      lines.push((i + 1) + "." + e.project_name + (e.promoter ? "-" + e.promoter : ""));
    });
    if (footer) lines.push(footer);
    return lines.join("\n");
  }

  function buildExcellentNoticeText() {
    var branch = state.branches.filter(function (b) { return String(b.id) === String(state.rankBranch); })[0];
    var wk = state.weeks.filter(function (w) { return w.key === state.rankWeek; })[0];
    if (!branch || !wk) return "";
    var topItems = topScoredEntries(entriesOfBranch(branch.name));
    if (!topItems.length) return "";
    function oneNotice(it) {
      var lines = [];
      lines.push("【" + branch.name + " " + wk.endMonth + "月第" + cnNum(wk.no) + "周优秀 331 改善】");
      lines.push("【项目名称】：" + (it.project_name || ""));
      lines.push("【改善区域】：" + branch.name);
      lines.push("【改善人员】：" + (it.promoter || ""));
      lines.push("【改 善 前】：");
      lines.push(it.before_content || "");
      lines.push("【改 善 后】：");
      lines.push(it.after_content || "");
      lines.push("【改善收益】：");
      if (it.benefit) lines.push(it.benefit);
      return lines.join("\n");
    }
    return topItems.map(oneNotice).join("\n\n————————\n\n");
  }

  async function openNotice() {
    if (state.rankMode !== "week") { toast("请在周度视图生成", true); return; }
    var text = await buildNoticeText();
    if (!text) { toast("请先选择分厂和周次", true); return; }
    $("#noticeTitle").textContent = "验收通知文字";
    $("#noticeText").value = text;
    $("#noticeModal").classList.remove("hidden");
  }

  function openExcellentNotice() {
    if (state.rankMode !== "week") { toast("请在周度视图生成", true); return; }
    var text = buildExcellentNoticeText();
    if (!text) { toast(state.rankWeek ? "本周暂无已评分项目" : "请先选择分厂和周次", true); return; }
    $("#noticeTitle").textContent = "优秀改善通知文字";
    $("#noticeText").value = text;
    $("#noticeModal").classList.remove("hidden");
  }

  function copyNotice() {
    var ta = $("#noticeText");
    ta.focus();
    ta.select();
    var text = ta.value;
    function done() { toast("已复制"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        try { document.execCommand("copy"); done(); } catch (e) { toast("复制失败，请手动选择", true); }
      });
    } else {
      try { document.execCommand("copy"); done(); } catch (e) { toast("复制失败，请手动选择", true); }
    }
  }

  // ---------------------------------------------------------------- events
  function bind() {
    $all(".tab").forEach(function (t) {
      t.addEventListener("click", function () { switchTab(t.dataset.tab); });
    });
    $("#refreshBtn").addEventListener("click", function () {
      loadBootstrap();
      loadMonths().then(function () { return loadWeeksForMonth(state.rankMonth); })
        .then(function () { loadRank(); });
      if (state.adminKey) loadAdminData();
      toast("已刷新");
    });

    $("#branchSelect").addEventListener("change", function () { populateModules(); populateAreas(); resetBulkImport(); });
    $("#areaSelect").addEventListener("change", function () { recomputeProjectName(); });
    $("#projectTypeSelect").addEventListener("change", function () { recomputeProjectName(); });
    $("#modelInput").addEventListener("input", function () { recomputeProjectName(); });
    $("#projectInput").addEventListener("input", function () {
      var v = this.value.trim();
      state.projectNameManual = !!v && v !== autoProjectName();
    });
    $("#projectInput").addEventListener("blur", function () {
      if (!this.value.trim()) { state.projectNameManual = false; recomputeProjectName(true); }
    });
    $("#entryForm").addEventListener("submit", submitEntry);
    $("#downloadTemplateBtn").addEventListener("click", downloadBulkTemplate);
    $("#bulkFileInput").addEventListener("change", function () {
      var file = this.files && this.files[0];
      this.value = "";
      if (file) parseBulkFile(file);
    });
    $("#bulkImportBtn").addEventListener("click", importBulkRows);

    $all(".file-overlay").forEach(function (input) {
      input.addEventListener("change", function () {
        if (input.id === "bulkFileInput") return;
        if (input.dataset.photoGroup) return;
        var group = input.dataset.group || "before";
        if (this.files && this.files.length) addPhotos(group, this.files);
        this.value = "";
      });
    });
    $("#beforeList").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del]");
      if (del) { state.photos.before.splice(Number(del.dataset.index), 1); renderPhotos("before"); }
    });
    $("#afterList").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del]");
      if (del) { state.photos.after.splice(Number(del.dataset.index), 1); renderPhotos("after"); }
    });

    // ranking filters
    $all("#rankSwitch .seg").forEach(function (s) {
      s.addEventListener("click", function () {
        state.rankMode = s.dataset.rank;
        $all("#rankSwitch .seg").forEach(function (x) { x.classList.toggle("active", x === s); });
        loadRank();
      });
    });
    $("#branchFilter").addEventListener("change", function () {
      state.rankBranch = this.value;
      state.filterPromoter = "";
      loadRank();
    });
    $("#branchRank").addEventListener("click", function (e) {
      var card = e.target.closest("[data-branch-id]");
      if (!card) return;
      var sel = $("#branchFilter");
      sel.value = String(card.dataset.branchId);
      state.rankBranch = sel.value;
      state.filterPromoter = "";
      loadRank();
    });
    $("#monthPickerRank").addEventListener("change", function () {
      state.rankMonth = this.value;
      state.rankWeek = "";
      loadWeeksForMonth(state.rankMonth).then(loadRank);
    });
    $("#weekPicker").addEventListener("change", function () {
      state.rankWeek = this.value;
      loadRank();
    });
    $("#monthDropdownBtn").addEventListener("click", function (e) {
      e.stopPropagation();
      $("#monthMenu").classList.toggle("hidden");
    });
    $("#monthMenu").addEventListener("click", function (e) {
      e.stopPropagation();
      if (e.target.closest("#monthClear")) {
        state.selectedMonths = [];
        renderMonthMenu();
        loadRank();
      }
    });
    $("#monthMenu").addEventListener("change", function (e) {
      var cb = e.target.closest('input[type="checkbox"]');
      if (!cb) return;
      var m = cb.value;
      var i = state.selectedMonths.indexOf(m);
      if (cb.checked && i === -1) state.selectedMonths.push(m);
      if (!cb.checked && i !== -1) state.selectedMonths.splice(i, 1);
      renderMonthMenu();
      loadRank();
    });
    document.addEventListener("click", function () {
      var menu = $("#monthMenu");
      if (menu) menu.classList.add("hidden");
    });
    $("#exportBtn").addEventListener("click", function () {
      var months = (state.selectedMonths.length ? state.selectedMonths.slice() : [monthStr(new Date())]).sort();
      exportExcel(months, state.rankBranch, {
        promoter: state.filterPromoter.trim()
      }).catch(function (err) { toast(err.message, true); });
    });
    $("#filterPromoter").addEventListener("input", function () {
      state.filterPromoter = this.value.trim();
      refreshMonthView();
    });
    $("#clearMonthFilters").addEventListener("click", function () {
      state.filterPromoter = "";
      $("#filterPromoter").value = "";
      renderMonthFilters();
      refreshMonthView();
    });

    // score session + stars
    $("#startScoreBtn").addEventListener("click", startScoring);
    $("#endScoreBtn").addEventListener("click", endScoring);
    $("#refreshScorerBtn").addEventListener("click", function () {
      var v = $("#currentScorerInput").value.trim();
      if (v) localStorage.setItem("improvement_scorer", v);
      loadScorerStatus();
    });
    $("#currentScorerInput").addEventListener("change", function () {
      var v = this.value.trim();
      if (v) localStorage.setItem("improvement_scorer", v);
      loadScorerStatus();
    });
    $("#currentScorerInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        var v = this.value.trim();
        if (v) localStorage.setItem("improvement_scorer", v);
        loadScorerStatus();
      }
    });
    $("#scoreDetailBtn").addEventListener("click", function () { openDetail(); });
    $("#closeDetail").addEventListener("click", function () {
      $("#detailModal").classList.add("hidden");
      stopDetailTimer();
    });
    $("#detailModal").addEventListener("click", function (e) {
      if (e.target === this) {
        this.classList.add("hidden");
        stopDetailTimer();
      }
    });

    buildStars();
    renderStars();
    $("#starRow").addEventListener("click", function (e) {
      var star = e.target.closest(".star");
      if (!star) return;
      var idx = Number(star.dataset.star);
      var rect = star.getBoundingClientRect();
      var left = (e.clientX - rect.left) < rect.width / 2;
      state.scorePoints = idx * 2 + (left ? 1 : 2);
      renderStars();
    });
    $("#clearScoreBtn").addEventListener("click", function () { state.scorePoints = 0; renderStars(); });
    $("#closeScore").addEventListener("click", closeScore);
    $("#cancelScore").addEventListener("click", closeScore);
    $("#saveScore").addEventListener("click", saveScore);
    $("#scoreModal").addEventListener("click", function (e) { if (e.target === this) closeScore(); });

    $("#closeEdit").addEventListener("click", closeEdit);
    $("#cancelEdit").addEventListener("click", closeEdit);
    $("#saveEdit").addEventListener("click", saveEdit);
    $("#editModal").addEventListener("click", function (e) { if (e.target === this) closeEdit(); });

    // delegated: score / photo / delete entry
    document.addEventListener("click", function (e) {
      var pasteForm = e.target.closest("[data-paste-form]");
      if (pasteForm) { pasteFormPhotos(pasteForm.dataset.pasteForm); return; }
      var pasteEdit = e.target.closest("[data-paste-edit]");
      if (pasteEdit) { pasteEditPhotos(pasteEdit.dataset.pasteEdit); return; }
      var baBtn = e.target.closest("[data-ba]");
      if (baBtn) {
        toast("正在生成 BA…");
        downloadFile("api/export-ba?entryId=" + baBtn.dataset.ba, "BA改善一页纸.pptx");
        return;
      }
      var scoreBtn = e.target.closest("[data-score]");
      if (scoreBtn) { openScore(Number(scoreBtn.dataset.score)); return; }
      var view = e.target.closest("[data-view]");
      if (view) { $("#viewerImg").src = view.dataset.view; $("#photoViewer").classList.remove("hidden"); return; }
      var photoBtn = e.target.closest("[data-photo-entry]");
      if (photoBtn) { openPhotoEdit(Number(photoBtn.dataset.photoEntry)); return; }
      var editBtn = e.target.closest("[data-edit-entry]");
      if (editBtn) { openEdit(Number(editBtn.dataset.editEntry)); return; }
      var delEntry = e.target.closest("[data-del-entry]");
      if (delEntry) {
        if (!window.confirm("确定删除这条改善项目？")) return;
        adminPost({ kind: "entry", action: "delete", id: Number(delEntry.dataset.delEntry) })
          .then(function () { toast("已删除"); loadAdminData(); loadRank(); })
          .catch(function (err) { toast(err.message, true); });
      }
    });
    $("#photoViewer").addEventListener("click", function () { this.classList.add("hidden"); });

    $("#genNoticeBtn").addEventListener("click", openNotice);
    $("#genExcellentBtn").addEventListener("click", openExcellentNotice);
    $("#copyNotice").addEventListener("click", copyNotice);
    $("#closeNotice").addEventListener("click", function () { $("#noticeModal").classList.add("hidden"); });
    $("#closeNotice2").addEventListener("click", function () { $("#noticeModal").classList.add("hidden"); });
    $("#noticeModal").addEventListener("click", function (e) { if (e.target === this) this.classList.add("hidden"); });

    $("#confirmKey").addEventListener("click", function () { closeKey($("#keyInput").value); });
    $("#cancelKey").addEventListener("click", function () { closeKey(null); });
    $("#closeKey").addEventListener("click", function () { closeKey(null); });
    $("#keyModal").addEventListener("click", function (e) { if (e.target === this) closeKey(null); });
    $("#keyInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); closeKey(this.value); }
      if (e.key === "Escape") { e.preventDefault(); closeKey(null); }
    });

    $("#savePhotoEdit").addEventListener("click", savePhotoEdit);
    $("#closePhotoEdit").addEventListener("click", function () {
      $("#photoEditModal").classList.add("hidden");
      state.photoEdit = { entry: null, before: [], after: [] };
      state.photoKey = "";
      state.photoPublic = false;
    });
    $("#photoEditModal").addEventListener("click", function (e) {
      if (e.target === this) {
        this.classList.add("hidden");
        state.photoEdit = { entry: null, before: [], after: [] };
        state.photoKey = "";
        state.photoPublic = false;
        return;
      }
      var del = e.target.closest("[data-photo-del]");
      if (del) {
        var group = del.dataset.photoDel;
        var idx = Number(del.dataset.photoIndex);
        state.photoEdit[group].splice(idx, 1);
        renderPhotoEdit();
      }
    });
    $("#photoEditModal").addEventListener("change", function (e) {
      var input = e.target.closest("input[data-photo-group]");
      if (!input) return;
      var group = input.dataset.photoGroup;
      if (input.files && input.files.length) addPhotoEdit(group, input.files);
      input.value = "";
    });

    $("#downloadNowBtn").addEventListener("click", function () {
      savePendingDownload().catch(function (err) { toast(err.message, true); });
    });
    $("#closeDownload").addEventListener("click", function () {
      $("#downloadModal").classList.add("hidden");
      pendingDownload = null;
    });
    $("#downloadModal").addEventListener("click", function (e) {
      if (e.target === this) { this.classList.add("hidden"); pendingDownload = null; }
    });

    // admin
    $("#adminLoginBtn").addEventListener("click", function () { adminLogin(false); });
    $("#adminKeyInput").addEventListener("keydown", function (e) { if (e.key === "Enter") adminLogin(false); });
    $("#adminLogoutBtn").addEventListener("click", adminLogout);
    $("#noticeBranchSelect").addEventListener("change", loadNoticeTemplate);
    $("#saveNoticeTemplate").addEventListener("click", saveNoticeTemplate);
    $("#resetNoticeTemplate").addEventListener("click", resetNoticeTemplate);
    $("#addBranchBtn").addEventListener("click", addBranch);
    $("#addTypeBtn").addEventListener("click", function () {
      var name = $("#newTypeInput").value.trim();
      if (!name) { toast("请输入项目类型名称", true); return; }
      adminPost({ kind: "project_type", action: "create", name: name })
        .then(function () { $("#newTypeInput").value = ""; toast("已添加项目类型"); loadAdminData(); })
        .catch(function (err) { toast(err.message, true); });
    });
    $("#newTypeInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); $("#addTypeBtn").click(); }
    });
    $("#typeChips").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del-type]");
      if (!del) return;
      if (!window.confirm("删除项目类型？已有记录会保留原类型名称。")) return;
      adminPost({ kind: "project_type", action: "delete", id: Number(del.dataset.delType) })
        .then(function () { toast("已删除项目类型"); loadAdminData(); })
        .catch(function (err) { toast(err.message, true); });
    });
    $("#changeKeyBtn").addEventListener("click", function () {
      var nk = $("#newKeyInput").value.trim();
      if (nk.length < 4) { toast("新密钥至少 4 位", true); return; }
      api("api/admin/key", { method: "POST", admin: true, body: { newKey: nk } })
        .then(function () {
          state.adminKey = nk;
          sessionStorage.setItem("improvement_admin_key", nk);
          $("#newKeyInput").value = "";
          toast("密钥已更新，请牢记");
        }).catch(function (err) { toast(err.message, true); });
    });

    $("#branchKeyList").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-set-branch-key]");
      if (!btn) return;
      var card = btn.closest(".branch-card");
      var input = $(".branch-key-input", card);
      var key = input ? input.value.trim() : "";
      if (key.length < 4) { toast("分厂密码至少 4 位", true); return; }
      api("api/admin/branch-key", {
        method: "POST",
        headers: { "X-Admin-Key": state.adminKey },
        body: { branchId: Number(btn.dataset.setBranchKey), newKey: key }
      }).then(function () {
        toast("分厂密码已保存");
        renderBranchKeys();
      }).catch(function (err) { toast(err.message, true); });
    });

    $("#branchList").addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      var t = e.target;
      var card = t.closest(".branch-card");
      if (!card) return;
      if (t.classList.contains("new-module")) { e.preventDefault(); var mb = $("[data-add-module]", card); if (mb) mb.click(); }
      else if (t.classList.contains("new-area")) { e.preventDefault(); var ab = $("[data-add-area]", card); if (ab) ab.click(); }
    });
    $("#branchList").addEventListener("click", function (e) {
      var delBranch = e.target.closest("[data-del-branch]");
      if (delBranch) {
        if (!window.confirm("删除分厂会同时删除其模块和改善区域，确定？")) return;
        adminPost({ kind: "branch", action: "delete", id: Number(delBranch.dataset.delBranch) })
          .then(function () { toast("已删除分厂"); loadAdminData(); })
          .catch(function (err) { toast(err.message, true); });
        return;
      }
      var delModule = e.target.closest("[data-del-module]");
      if (delModule) {
        adminPost({ kind: "module", action: "delete", id: Number(delModule.dataset.delModule) })
          .then(function () { toast("已删除模块"); loadAdminData(); })
          .catch(function (err) { toast(err.message, true); });
        return;
      }
      var delArea = e.target.closest("[data-del-area]");
      if (delArea) {
        adminPost({ kind: "area", action: "delete", id: Number(delArea.dataset.delArea) })
          .then(function () { toast("已删除改善区域"); loadAdminData(); })
          .catch(function (err) { toast(err.message, true); });
        return;
      }
      var addModule = e.target.closest("[data-add-module]");
      if (addModule) {
        var card = addModule.closest(".branch-card");
        var input = $(".new-module", card);
        var name = input.value.trim();
        if (!name) { toast("请输入模块名称", true); return; }
        adminPost({ kind: "module", action: "create", branchId: Number(addModule.dataset.addModule), name: name })
          .then(function () { toast("已添加模块"); loadAdminData(); })
          .catch(function (err) { toast(err.message, true); });
        return;
      }
      var addArea = e.target.closest("[data-add-area]");
      if (addArea) {
        var card2 = addArea.closest(".branch-card");
        var input2 = $(".new-area", card2);
        var name2 = input2.value.trim();
        if (!name2) { toast("请输入改善区域名称", true); return; }
        adminPost({ kind: "area", action: "create", branchId: Number(addArea.dataset.addArea), name: name2 })
          .then(function () { toast("已添加改善区域"); loadAdminData(); })
          .catch(function (err) { toast(err.message, true); });
      }
    });
  }

  // ---------------------------------------------------------------- init
  function init() {
    bind();
    refreshNameSuggestions();
    var savedName = lastName();
    if (savedName && !$("#promoterInput").value) $("#promoterInput").value = savedName;

    api("api/config").then(function (cfg) {
      if (cfg.title) {
        document.title = cfg.title;
        var h = document.querySelector(".brand-text h1");
        if (h) h.textContent = cfg.title.replace("331 ", "");
      }
    }).catch(function () {});

    loadBootstrap().then(function () {
      if (state.adminKey) adminLogin(true);
    }).catch(function (err) { toast("加载基础数据失败：" + err.message, true); });

    loadMonths().then(function () {
      return loadWeeksForMonth(state.rankMonth);
    }).then(function () {
      loadRank();
    }).catch(function () { loadRank(); });
  }

  init();
})();
