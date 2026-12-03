(function () {
  "use strict";

  var CFG = window.APP_CONFIG || {};
  var SB = String(CFG.SUPABASE_URL || "").replace(/\/+$/, "");
  var configured = !!(
    SB &&
    SB.indexOf("YOUR-PROJECT") === -1 &&
    CFG.SUPABASE_ANON_KEY &&
    String(CFG.SUPABASE_ANON_KEY).indexOf("YOUR-ANON") === -1
  );
  var BUCKET = CFG.PHOTO_BUCKET || "photos";
  var MAX_PHOTOS = 4;

  var state = {
    branches: [],
    projectTypes: [],
    months: [],
    weeks: [],
    entries: [],
    rankMode: "week",
    rankMonth: "",
    rankWeek: "",
    rankBranch: "",
    selectedMonths: [],
    photos: { before: [], after: [] },
    projectNameManual: false,
    pickTarget: null
  };

  // ---------------------------------------------------------------- utils
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function toast(msg, isErr) {
    var el = $("#toast");
    el.textContent = msg;
    el.className = "toast" + (isErr ? " err" : "");
    clearTimeout(toast.__t);
    toast.__t = setTimeout(function () { el.className = "toast hidden"; }, 3000);
  }

  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function monthStr(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1); }

  // 周六 17:00 为周节点
  function weekKey(date) {
    var dt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 17, 0, 0);
    var wd = (dt.getDay() + 6) % 7; // 周一=0，周六=5
    var daysBack = (wd - 5 + 7) % 7;
    var cand = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - daysBack, 17, 0, 0);
    if (cand > dt) cand = new Date(cand.getTime() - 7 * 86400000);
    return ymd(cand);
  }

  function fmtMD(d) { return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }

  function weeksInMonth(month) {
    var parts = String(month).split("-");
    var y = Number(parts[0]), m = Number(parts[1]);
    var out = [], no = 0;
    var d = new Date(y, m - 1, 1);
    var curKey = weekKey(new Date());
    while (d.getMonth() === m - 1) {
      if (d.getDay() === 6) {
        no += 1;
        var end = new Date(y, m - 1, d.getDate(), 17, 0, 0);
        var start = new Date(end.getTime() - 7 * 86400000);
        var key = ymd(start);
        out.push({
          key: key,
          no: no,
          endMonth: end.getMonth() + 1,
          endDate: end.getDate(),
          current: key === curKey,
          label: "第" + no + "周（" + fmtMD(start) + " 17:00 ~ " + fmtMD(end) + " 17:00）"
        });
      }
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  function recentMonths(n) {
    var out = [], now = new Date();
    var y = now.getFullYear(), m = now.getMonth() + 1;
    for (var i = 0; i < n; i++) {
      var mm = m - i, yy = y;
      while (mm <= 0) { mm += 12; yy -= 1; }
      out.push(yy + "-" + pad2(mm));
    }
    return out;
  }

  function mediaUrl(u) {
    u = String(u == null ? "" : u);
    return /^https?:\/\//.test(u) ? u : u.replace(/^\/+/, "");
  }

  // ---------------------------------------------------------------- supabase REST
  function sbHeaders(extra) {
    var h = {
      apikey: CFG.SUPABASE_ANON_KEY || "",
      Authorization: "Bearer " + (CFG.SUPABASE_ANON_KEY || "")
    };
    var e = extra || {};
    for (var k in e) if (Object.prototype.hasOwnProperty.call(e, k)) h[k] = e[k];
    return h;
  }

  function rest(path, opts) {
    opts = opts || {};
    if (!configured) return Promise.reject(new Error("请先在 config.js 填写 Supabase URL 和 anon key"));
    var headers = sbHeaders(opts.headers || {});
    if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    return fetch(SB + "/rest/v1/" + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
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
    var name = prefix + "_" + Date.now() + "_" + Math.random().toString(36).slice(2) + "." + ext;
    var url = SB + "/storage/v1/object/" + encodeURIComponent(BUCKET) + "/" + name;
    return fetch(url, {
      method: "POST",
      headers: sbHeaders({ "Content-Type": blob.type || "image/jpeg", "x-upsert": "false" }),
      body: blob
    }).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) {
          var msg = text;
          try { var d = JSON.parse(text); msg = d.message || d.error || text; } catch (e) {}
          throw new Error("照片上传失败：" + msg);
        }
        return SB + "/storage/v1/object/public/" + BUCKET + "/" + name;
      });
    });
  }

  // ---------------------------------------------------------------- name memory
  var NAME_KEY = "improvement_names";
  var LAST_NAME_KEY = "improvement_last_name";

  function loadNames() {
    try { var a = JSON.parse(localStorage.getItem(NAME_KEY) || "[]"); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function refreshNameSuggestions() {
    var list = $("#deviceNames");
    if (!list) return;
    list.innerHTML = loadNames().map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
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
  function lastName() { return localStorage.getItem(LAST_NAME_KEY) || ""; }

  // ---------------------------------------------------------------- tabs
  function switchTab(name) {
    $all(".tab").forEach(function (t) { t.classList.toggle("active", t.dataset.tab === name); });
    $all(".page").forEach(function (p) { p.classList.toggle("active", p.id === "page-" + name); });
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (name === "rank") loadRank();
  }

  // ---------------------------------------------------------------- base data
  function loadBase() {
    if (!configured) return Promise.resolve();
    return Promise.all([
      rest("project_types?select=id,name&order=id"),
      rest("branches?select=id,name&order=id"),
      rest("modules?select=id,branch_id,name&order=id"),
      rest("areas?select=id,branch_id,name&order=id")
    ]).then(function (r) {
      state.projectTypes = r[0] || [];
      var branches = r[1] || [], modules = r[2] || [], areas = r[3] || [];
      state.branches = branches.map(function (b) {
        b.modules = modules.filter(function (m) { return m.branch_id === b.id; });
        b.areas = areas.filter(function (a) { return a.branch_id === b.id; });
        return b;
      });
      populateProjectTypes();
      populateBranches();
      populateBranchFilter();
      if (!state.branches.length) {
        toast("Supabase 里还没有分厂数据，请先执行 schema.sql", true);
      }
    });
  }

  function populateProjectTypes() {
    $("#projectTypeSelect").innerHTML = '<option value="">请选择项目类型</option>' +
      state.projectTypes.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + "</option>"; }).join("");
    recomputeProjectName();
  }

  function populateBranches() {
    $("#branchSelect").innerHTML = '<option value="">请选择分厂</option>' +
      state.branches.map(function (b) { return '<option value="' + b.id + '">' + esc(b.name) + "</option>"; }).join("");
    populateModules();
    populateAreas();
  }

  function currentBranch() {
    var id = Number($("#branchSelect").value);
    return state.branches.filter(function (b) { return b.id === id; })[0] || null;
  }

  function populateModules() {
    var b = currentBranch();
    var sel = $("#moduleSelect");
    if (!b) { sel.innerHTML = '<option value="">请先选择分厂</option>'; return; }
    sel.innerHTML = '<option value="">请选择模块</option>' + b.modules.map(function (m) {
      return '<option value="' + m.id + '">' + esc(m.name) + "</option>";
    }).join("");
  }

  function populateAreas() {
    var b = currentBranch();
    var sel = $("#areaSelect");
    if (!b) { sel.innerHTML = '<option value="">请先选择分厂</option>'; return; }
    sel.innerHTML = '<option value="">请选择改善区域</option>' + b.areas.map(function (a) {
      return '<option value="' + a.id + '">' + esc(a.name) + "</option>";
    }).join("");
    recomputeProjectName();
  }

  function populateBranchFilter() {
    $("#branchFilter").innerHTML = '<option value="">全部分厂</option>' + state.branches.map(function (b) {
      return '<option value="' + b.id + '">' + esc(b.name) + "</option>";
    }).join("");
    $("#branchFilter").value = state.rankBranch;
  }

  function optionText(sel) {
    if (!sel.value) return "";
    var opt = sel.options[sel.selectedIndex];
    return opt ? opt.textContent.trim() : "";
  }
  function autoProjectName() {
    return [optionText($("#areaSelect")), $("#modelInput").value.trim(), optionText($("#projectTypeSelect"))]
      .filter(Boolean).join(" ");
  }
  function recomputeProjectName(force) {
    if (state.projectNameManual && !force) return;
    $("#projectInput").value = autoProjectName();
  }

  // ---------------------------------------------------------------- photos
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 1600, w = img.width, h = img.height;
          if (w > max || h > max) {
            var ratio = Math.min(max / w, max / h);
            w = Math.round(w * ratio); h = Math.round(h * ratio);
          }
          var canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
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

  function renderPhotos(group) {
    $("#" + group + "List").innerHTML = state.photos[group].map(function (url, i) {
      return '<div class="thumb"><img src="' + url + '" data-view="' + url + '" alt="照片" />' +
        '<button type="button" class="del" data-del="' + group + '" data-index="' + i + '">✕</button></div>';
    }).join("");
  }

  // ---------------------------------------------------------------- submit
  function submitEntry(e) {
    e.preventDefault();
    if (!configured) { toast("请先配置 config.js 里的 Supabase URL 和 anon key", true); return; }
    recomputeProjectName();
    if (!$("#projectInput").value.trim()) recomputeProjectName(true);

    var branch = currentBranch();
    var moduleId = Number($("#moduleSelect").value);
    var areaId = Number($("#areaSelect").value);
    var typeId = Number($("#projectTypeSelect").value);
    var projectName = $("#projectInput").value.trim();
    var promoter = $("#promoterInput").value.trim();
    var beforeContent = $("#beforeContentInput").value.trim();
    var afterContent = $("#afterContentInput").value.trim();
    var modelNo = $("#modelInput").value.trim();
    var moduleName = (branch && branch.modules.filter(function (m) { return m.id === moduleId; })[0] || {}).name || "";
    var areaName = (branch && branch.areas.filter(function (a) { return a.id === areaId; })[0] || {}).name || "";
    var typeName = (state.projectTypes.filter(function (t) { return t.id === typeId; })[0] || {}).name || "";

    if (!branch) { toast("请选择分厂", true); return; }
    if (!moduleId) { toast("请选择模块", true); return; }
    if (!areaId) { toast("请选择改善区域", true); return; }
    if (!typeId) { toast("请选择项目类型", true); return; }
    if (!projectName) { toast("请填写项目名称", true); return; }
    if (!beforeContent) { toast("请填写改善前内容描述", true); return; }
    if (!afterContent) { toast("请填写改善后内容描述", true); return; }

    if (promoter) rememberName(promoter);
    var btn = $("#submitBtn");
    btn.disabled = true;
    btn.textContent = "提交中…";

    var beforeUploads = state.photos.before.map(function (u) { return uploadPhoto(u, "before"); });
    var afterUploads = state.photos.after.map(function (u) { return uploadPhoto(u, "after"); });

    Promise.all([Promise.all(beforeUploads), Promise.all(afterUploads)])
      .then(function (urls) {
        var now = new Date();
        return rest("entries", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: {
            branch_id: branch.id, branch_name: branch.name,
            module_id: moduleId, module_name: moduleName,
            area_id: areaId, area_name: areaName,
            project_type_id: typeId, project_type_name: typeName,
            project_name: projectName,
            model_no: modelNo,
            promoter: promoter,
            before_content: beforeContent,
            after_content: afterContent,
            before_photos: urls[0],
            after_photos: urls[1],
            week: weekKey(now),
            month: monthStr(now)
          }
        });
      })
      .then(function () {
        toast("提交成功");
        $("#entryForm").reset();
        state.photos.before = [];
        state.photos.after = [];
        state.projectNameManual = false;
        renderPhotos("before");
        renderPhotos("after");
        populateProjectTypes();
        populateBranches();
        if (lastName()) $("#promoterInput").value = lastName();
        state.rankWeek = weekKey(new Date());
        state.rankMonth = monthStr(new Date());
        initWeekSelectors();
        switchTab("rank");
      })
      .catch(function (err) { toast(err.message, true); })
      .then(function () { btn.disabled = false; btn.textContent = "提交改善"; });
  }

  // ---------------------------------------------------------------- ranking
  function renderMonthSelect() {
    $("#monthPickerRank").innerHTML = state.months.map(function (m) {
      return '<option value="' + m + '">' + m.replace("-", " 年 ") + " 月</option>";
    }).join("");
    $("#monthPickerRank").value = state.rankMonth;
    renderMonthMenu();
  }

  function renderMonthMenu() {
    var n = state.selectedMonths.length;
    $("#monthDropdownBtn").textContent = n === 0 ? "选择月份（默认当月）" : (n === 1 ? state.selectedMonths[0] : "已选 " + n + " 个月份");
    $("#monthMenu").innerHTML = state.months.map(function (m) {
      var on = state.selectedMonths.indexOf(m) !== -1;
      return '<label class="dropdown-item"><input type="checkbox" value="' + m + '"' + (on ? " checked" : "") + " /> <span>" + m + "</span></label>";
    }).join("") + '<div class="dropdown-clear" id="monthClear">清空选择</div>';
  }

  function initWeekSelectors() {
    state.months = recentMonths(12);
    if (state.months.indexOf(state.rankMonth) === -1) state.rankMonth = state.months[0];
    renderMonthSelect();
    loadWeeksForMonth(state.rankMonth);
  }

  function loadWeeksForMonth(month) {
    state.weeks = weeksInMonth(month);
    $("#weekPicker").innerHTML = state.weeks.map(function (w) {
      return '<option value="' + w.key + '">' + esc(w.label) + (w.current ? " 本周" : "") + "</option>";
    }).join("");
    var cur = state.weeks.filter(function (w) { return w.current; })[0];
    var exists = state.weeks.some(function (w) { return w.key === state.rankWeek; });
    if (cur) state.rankWeek = cur.key;
    else if (!exists) state.rankWeek = state.weeks.length ? state.weeks[state.weeks.length - 1].key : "";
    $("#weekPicker").value = state.rankWeek;
  }

  function loadRank() {
    if (!configured) return;
    if (state.rankMode === "week") {
      if (!state.rankWeek) return;
      var wk = state.weeks.filter(function (w) { return w.key === state.rankWeek; })[0];
      rest("entries?select=*&week=eq." + encodeURIComponent(state.rankWeek) + "&order=created_at.desc")
        .then(function (data) { state.entries = data || []; renderRank(wk ? wk.label : state.rankWeek); })
        .catch(function (err) { toast(err.message, true); });
    } else {
      var months = (state.selectedMonths.length ? state.selectedMonths.slice() : [monthStr(new Date())]).sort();
      var filter = months.length === 1 ? "month=eq." + months[0] : "month=in.(" + months.join(",") + ")";
      rest("entries?select=*&" + filter + "&order=created_at.desc")
        .then(function (data) {
          state.entries = data || [];
          var label = months.length === 1 ? months[0] : months[0] + " ~ " + months[months.length - 1];
          renderRank(label);
        })
        .catch(function (err) { toast(err.message, true); });
    }
  }

  function entriesOfBranch(name) {
    return state.entries.filter(function (e) { return e.branch_name === name; });
  }

  function countBy(list, key) {
    var map = {};
    list.forEach(function (e) { var k = e[key] || "未填写"; map[k] = (map[k] || 0) + 1; });
    return Object.keys(map).map(function (k) { return { name: k, count: map[k] }; })
      .sort(function (a, b) { return b.count - a.count; });
  }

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
      .sort(function (a, b) { return b.count - a.count; });
  }

  function renderRank(periodLabel) {
    var isWeek = state.rankMode === "week";
    $("#periodFilter").classList.toggle("hidden", !isWeek);
    $("#monthFilter").classList.toggle("hidden", isWeek);
    $("#genNoticeBtn").classList.toggle("hidden", !isWeek);
    $("#periodPill").textContent = periodLabel || "";

    var branchId = state.rankBranch ? Number(state.rankBranch) : null;
    var branch = branchId ? state.branches.filter(function (b) { return b.id === branchId; })[0] : null;

    if (!branch) {
      $("#allView").classList.remove("hidden");
      $("#branchView").classList.add("hidden");
      renderAllView();
    } else {
      $("#allView").classList.add("hidden");
      $("#branchView").classList.remove("hidden");
      renderBranchView(branch);
    }
  }

  function renderAllView() {
    var rows = state.branches.map(function (b) {
      var items = entriesOfBranch(b.name);
      return { name: b.name, total: items.length, types: countBy(items, "project_type_name"), mods: moduleCounts(b, items) };
    }).sort(function (a, b) { return b.total - a.total; });

    function tags(arr) {
      return arr.length ? arr.map(function (x) {
        return '<span class="rank-tag">' + esc(x.name) + " <b>" + x.count + "</b></span>";
      }).join("") : '<span class="branch-note">暂无</span>';
    }

    $("#branchRank").innerHTML = rows.length ? rows.map(function (r, idx) {
      var cls = idx === 0 ? "top1" : idx === 1 ? "top2" : idx === 2 ? "top3" : "";
      return '<div class="rank-card ' + cls + '">' +
        '<div class="rank-no"><b>' + (idx + 1) + "</b><span>第" + (idx + 1) + "名</span></div>" +
        '<div class="rank-body">' +
          '<div class="rank-head"><span class="rank-branch">' + esc(r.name) + '</span><span class="rank-count">' + r.total + " 个</span></div>" +
          '<div class="rank-line"><span class="rank-line-label">项目类型</span>' + tags(r.types) + "</div>" +
          '<div class="rank-line"><span class="rank-line-label">模块占比</span>' + tags(r.mods) + "</div>" +
        "</div></div>";
    }).join("") : '<div class="card empty">当前周期暂无提交</div>';

    $("#entryCount").textContent = state.entries.length + " 项";
    $("#entryList").innerHTML = state.entries.length
      ? state.entries.map(entryCard).join("")
      : '<div class="card empty">当前周期暂无改善项目</div>';
  }

  function renderBranchView(branch) {
    var items = entriesOfBranch(branch.name);
    $("#branchPill").textContent = branch.name;

    var mods = moduleCounts(branch, items);
    var max = mods.length ? Math.max.apply(null, mods.map(function (r) { return r.count; })) : 0;
    $("#moduleRank").innerHTML = mods.length ? mods.map(function (r) {
      var w = max ? Math.round((r.count / max) * 100) : 0;
      return '<div class="pk-row"><div class="pk-name">' + esc(r.name) + "</div>" +
        '<div class="pk-bar"><div class="pk-fill" style="width:' + w + '%"></div></div>' +
        '<div class="pk-count">' + r.count + "</div></div>";
    }).join("") : '<div class="empty">暂无模块</div>';

    $("#branchEntryCount").textContent = items.length + " 项";
    $("#branchEntries").innerHTML = items.length
      ? items.map(entryCard).join("")
      : '<div class="card empty">当前周期暂无改善项目</div>';
  }

  function entryCard(it) {
    var meta = [it.branch_name, it.project_type_name, it.module_name, it.area_name]
      .filter(function (x) { return x; }).map(esc).join(" / ");
    var modelLine = it.model_no ? '<div class="entry-sub">改善对象：' + esc(it.model_no) + "</div>" : "";
    var promoterLine = it.promoter ? " · 推进员 " + esc(it.promoter) : "";
    return '<div class="entry">' +
      '<div class="entry-head"><div>' +
        '<div class="entry-person">' + esc(it.project_name) + "</div>" +
        '<div class="entry-sub">' + meta + promoterLine + "</div>" +
      "</div></div>" +
      '<div class="entry-content"><span class="desc-tag before">改善前</span>' + esc(it.before_content) + "</div>" +
      '<div class="entry-content"><span class="desc-tag after">改善后</span>' + esc(it.after_content) + "</div>" +
      modelLine + photoGroups(it) +
    "</div>";
  }

  function photoGroups(it) {
    function group(label, urls) {
      if (!urls || !urls.length) return "";
      return '<div class="photo-group-label">' + label + '</div><div class="entry-photos">' +
        urls.map(function (u) {
          var src = mediaUrl(u);
          return '<div class="ph"><img src="' + src + '" data-view="' + src + '" alt="' + label + '" /><span>' + label + "</span></div>";
        }).join("") + "</div>";
    }
    var html = group("改善前", it.before_photos) + group("改善后", it.after_photos);
    return html ? '<div class="photo-groups">' + html + "</div>" : "";
  }

  function cnNum(n) {
    var a = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    return a[n] || String(n);
  }

  function buildNoticeText() {
    var branch = state.branches.filter(function (b) { return String(b.id) === String(state.rankBranch); })[0];
    var wk = state.weeks.filter(function (w) { return w.key === state.rankWeek; })[0];
    if (!branch || !wk) return "";
    var items = entriesOfBranch(branch.name).slice().sort(function (a, b) {
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });
    var start = new Date(wk.key + "T00:00:00");
    var thu = new Date(start.getTime() + 5 * 86400000);
    var shortName = branch.name.replace(/分厂$/, "");
    var lines = [];
    lines.push("【主题】" + wk.endMonth + "月第" + cnNum(wk.no) + "周" + shortName + "331改善（内部)验收");
    lines.push("【时间】" + (thu.getMonth() + 1) + "月" + thu.getDate() + "日下午15:00（周四）");
    lines.push("【参与人员】 厂长 各主管  IE");
    lines.push("【项目清单】：共" + items.length + "项 ");
    items.forEach(function (e, i) {
      lines.push((i + 1) + "." + e.project_name + (e.promoter ? "-" + e.promoter : ""));
    });
    lines.push("改善无大小，付诸于行动，落实于现场。");
    return lines.join("\n");
  }

  function openNotice() {
    if (state.rankMode !== "week") { toast("请在周度视图生成", true); return; }
    var text = buildNoticeText();
    if (!text) { toast("请先选择分厂和周次", true); return; }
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
      loadBase();
      if (state.rankMode === "week") loadRank(); else loadRank();
      toast("已刷新");
    });

    $("#branchSelect").addEventListener("change", function () { populateModules(); populateAreas(); });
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

    $all("[data-pick]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.pickTarget = btn.dataset.pick;
        var input = btn.dataset.capture === "1" ? $("#cameraPicker") : $("#filePicker");
        input.value = "";
        input.click();
      });
    });
    $("#filePicker").addEventListener("change", function () { if (state.pickTarget) addPhotos(state.pickTarget, this.files); });
    $("#cameraPicker").addEventListener("change", function () { if (state.pickTarget) addPhotos(state.pickTarget, this.files); });
    $("#beforeList").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del]");
      if (del) { state.photos.before.splice(Number(del.dataset.index), 1); renderPhotos("before"); }
    });
    $("#afterList").addEventListener("click", function (e) {
      var del = e.target.closest("[data-del]");
      if (del) { state.photos.after.splice(Number(del.dataset.index), 1); renderPhotos("after"); }
    });

    $all("#rankSwitch .seg").forEach(function (s) {
      s.addEventListener("click", function () {
        state.rankMode = s.dataset.rank;
        $all("#rankSwitch .seg").forEach(function (x) { x.classList.toggle("active", x === s); });
        loadRank();
      });
    });
    $("#branchFilter").addEventListener("change", function () {
      state.rankBranch = this.value;
      loadRank();
    });
    $("#monthPickerRank").addEventListener("change", function () {
      state.rankMonth = this.value;
      state.rankWeek = "";
      loadWeeksForMonth(state.rankMonth);
      loadRank();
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
      var i = state.selectedMonths.indexOf(cb.value);
      if (cb.checked && i === -1) state.selectedMonths.push(cb.value);
      if (!cb.checked && i !== -1) state.selectedMonths.splice(i, 1);
      renderMonthMenu();
      loadRank();
    });
    document.addEventListener("click", function () {
      var menu = $("#monthMenu");
      if (menu) menu.classList.add("hidden");
    });

    document.addEventListener("click", function (e) {
      var view = e.target.closest("[data-view]");
      if (view) { $("#viewerImg").src = view.dataset.view; $("#photoViewer").classList.remove("hidden"); }
    });
    $("#photoViewer").addEventListener("click", function () { this.classList.add("hidden"); });

    $("#genNoticeBtn").addEventListener("click", openNotice);
    $("#copyNotice").addEventListener("click", copyNotice);
    $("#closeNotice").addEventListener("click", function () { $("#noticeModal").classList.add("hidden"); });
    $("#closeNotice2").addEventListener("click", function () { $("#noticeModal").classList.add("hidden"); });
    $("#noticeModal").addEventListener("click", function (e) { if (e.target === this) this.classList.add("hidden"); });
  }

  // ---------------------------------------------------------------- init
  function init() {
    bind();
    refreshNameSuggestions();
    var saved = lastName();
    if (saved) $("#promoterInput").value = saved;
    initWeekSelectors();
    var qsWeek = (location.search.match(/[?&]week=([^&]+)/) || [])[1];
    if (qsWeek) {
      state.rankWeek = decodeURIComponent(qsWeek);
      if ($("#weekPicker").querySelector('option[value="' + state.rankWeek + '"]')) {
        $("#weekPicker").value = state.rankWeek;
      }
    }
    var qsBranch = (location.search.match(/[?&]branch=([^&]+)/) || [])[1];
    if (qsBranch) {
      state.rankBranch = decodeURIComponent(qsBranch);
      $("#branchFilter").value = state.rankBranch;
    }

    if (!configured) {
      toast("请先在 config.js 里填写 Supabase URL 和 anon key", true);
      return;
    }
    loadBase().then(function () {
      if (location.hash === "#rank") switchTab("rank");
      else loadRank();
    }).catch(function (err) { toast(err.message, true); });
  }

  init();
})();
