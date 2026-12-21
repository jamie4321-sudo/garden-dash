/* =========================================================
   GARDEN — app / router / renderers
   ========================================================= */
(function () {
  "use strict";
  const D = window.DATA;
  const app = document.getElementById("app");
  const crumb = document.getElementById("crumb");
  let _booting = false; // 시트 최초 로딩 중 → 스켈레톤 표시

  /* ---------- Supabase (신규 DB — config.js 에 url/anonKey 채우면 자동 활성화) ----------
     edu-sign 프로젝트(js/store.js)와 동일한 패턴: 화면은 "저장" 시 배열 전체를 넘기고,
     구글시트가 매번 탭을 clear() 후 다시 쓰던 것과 같은 의미로 여기서도
     "테이블 전체 삭제 후 재삽입"으로 옮긴다 — 앱 로직/위험도는 그대로, 저장소만 교체. */
  const SUPA = !!(window.CONFIG && window.CONFIG.supabase && window.CONFIG.supabase.url && window.CONFIG.supabase.anonKey);
  // Supabase 로 이관 완료된 화면의 D 키 — GAS(loadRemote)가 이 키들을 덮어쓰지 않도록 제외.
  // (이관 단계가 늘어날 때마다 이 목록에 추가)
  const SUPA_MIGRATED_KEYS = ["notices", "settlement", "plantIssues", "trainingRecords", "safetyMeetings", "safetyChecks", "safetyIncidents"];
  let _sb = null;
  function sb() {
    if (!_sb) {
      if (!window.supabase || !window.supabase.createClient) throw new Error("supabase-js 가 로드되지 않았습니다.");
      _sb = window.supabase.createClient(window.CONFIG.supabase.url, window.CONFIG.supabase.anonKey);
    }
    return _sb;
  }
  async function supaReplaceAll(table, rows, mapOut) {
    const del = await sb().from(table).delete().neq("id", 0);
    if (del.error) throw del.error;
    if (!rows || !rows.length) return;
    const ins = await sb().from(table).insert(rows.map(mapOut));
    if (ins.error) throw ins.error;
  }
  async function supaSelectAll(table, mapIn) {
    const res = await sb().from(table).select("*").order("id");
    if (res.error) throw res.error;
    return (res.data || []).map(mapIn);
  }

  /* ---------- helpers ---------- */
  const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  /* ===== 대시보드 타일 (게임즈 가든식 타일 그리드) ===== */
  const DASH_SHADES = ["var(--bt-c1)", "var(--bt-c2)", "var(--bt-c3)", "var(--bt-c4)", "var(--bt-c5)"];
  function dashCrewStats() {
    const crew = getCrew().filter((c) => c.status === "active");
    const dt = (c) => (c.disability == null ? "" : String(c.disability).trim());
    const typeMap = {};
    crew.forEach((c) => { const d = dt(c); if (d && d !== "비장애") typeMap[d] = (typeMap[d] || 0) + 1; });
    const types = Object.keys(typeMap).map((k) => [k, typeMap[k]]).sort((a, b) => b[1] - a[1]);
    const dis = types.reduce((s, t) => s + t[1], 0);
    const non = crew.filter((c) => dt(c) === "비장애").length;
    return { total: crew.length, dis, non, uncl: crew.length - dis - non, types };
  }
  /* 크루 구성 · 도넛 링 */
  function dashCrewRing(st) {
    const segs = st.types.map(([t, n], i) => ({ label: t, val: n, color: DASH_SHADES[i % DASH_SHADES.length] }));
    if (st.non) segs.push({ label: "비장애", val: st.non, color: "var(--bt-c0)" });
    if (st.uncl) segs.push({ label: "미분류", val: st.uncl, color: "var(--line)" });
    const R = 46, C = 2 * Math.PI * R, tot = st.total || 1, gap = segs.length > 1 ? 3 : 0;
    let off = 0;
    const rings = segs.map((s) => {
      const len = Math.max(0, (s.val / tot) * C - gap);
      const el = `<circle r="${R}" cx="60" cy="60" fill="none" stroke="${s.color}" stroke-width="16"
        stroke-dasharray="${len} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 60 60)"/>`;
      off += (s.val / tot) * C; return el;
    }).join("");
    const legend = segs.map((s) => `<div><i style="background:${s.color}"></i>${esc(s.label)}<b>${s.val}명</b></div>`).join("");
    return `<div class="bt bt--s2">
      <span class="bt__lbl">크루 구성 · ${st.total}명</span>
      ${st.total ? `<div class="bt-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">${rings}
          <text x="60" y="62" text-anchor="middle" class="bt-ring__n">${st.total}</text>
          <text x="60" y="80" text-anchor="middle" class="bt-ring__u">명</text></svg>
        <div class="bt-lg">${legend}</div></div>`
        : `<p class="muted" style="margin:0">재직 중인 크루가 없어요.</p>`}
    </div>`;
  }
  /* 식물 이슈 요약 — 미완료 수 · 이번 달 · 최근 3개월 많이 나온 이슈 */
  function dashIssueStats() {
    const list = getIssues();
    const now = new Date(), ym = `${now.getFullYear()}-${_pad(now.getMonth() + 1)}`;
    const from = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const fromKey = `${from.getFullYear()}-${_pad(from.getMonth() + 1)}-01`;
    const open = list.filter((x) => x.status !== "완료").length;
    const month = list.filter((x) => String(x.date || "").startsWith(ym)).length;
    const freq = {};
    list.filter((x) => String(x.date || "") >= fromKey).forEach((x) => {
      String(x.detail || "").split(/[,·/]/).map((s) => s.replace(/\s*발생$/, "").trim()).filter(Boolean)
        .forEach((k) => { freq[k] = (freq[k] || 0) + 1; });
    });
    const top = Object.keys(freq).map((k) => [k, freq[k]]).sort((a, b) => b[1] - a[1]);
    return { open, month, top };
  }
  function dashToday() {
    const d = new Date();
    return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WX_DOW[d.getDay()]}요일`;
  }
  // 대시보드 첫머리 : 메인 칠판 간판은 GROWPHY (칠판 간판에 분필로 글씨가 써지고 새싹이 뿅 올라와요. 기본 배너는 두더지 펭귄이 움직임) + 날씨별 배너(비, 눈, 폭염, 모두 같은 칠판 간판)
  // 날씨에 맞춰 교체 : 비 / 눈 / 폭염(체감 33도 이상). 주소 뒤에 ?wx=rain|snow|heat 를 붙이면 미리 볼 수 있어요
  let _glT0 = 0, _glKind = "";
  const GL_FORCE = (() => { try { return new URLSearchParams(location.search).get("wx") || ""; } catch (e) { return ""; } })();
  function glKindOf(code, feel) {
    if (GL_FORCE) return GL_FORCE;
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return "rain";
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
    if (feel >= 33) return "heat";
    return "";
  }
  const glSrc = (k) => k ? `img/growlab/wx-${k}.webp?v=20261218g` : "";
  function glWeather(code, feel) {
    _glKind = glKindOf(code, feel);
    const b = document.querySelector(".gl-band");
    if (!b) return;
    const im = b.querySelector(".gl-wx");
    if (_glKind) { if (im) im.src = glSrc(_glKind); b.dataset.wx = _glKind; }
    else delete b.dataset.wx;
  }
  function dashHello() {
    const who = currentUser(), nm = who && who.indexOf("링키지랩") < 0 ? `, ${esc(who)}님` : "";
    const open = dashIssueStats().open;
    if (!_glT0) _glT0 = Date.now();
    const skip = ((Date.now() - _glT0) / 1000).toFixed(2); // 다시 그려져도 글씨 쓰기가 처음부터 반복되지 않게
    const wc = wxCache(), kind = wc && wc.cur ? glKindOf(wc.cur.weather_code, wc.cur.apparent_temperature) : (GL_FORCE || _glKind);
    const star = (c, x, y, f) => `<path class="gl-spk ${c}" transform="translate(${x} ${y})" fill="${f || "#fff4b8"}" d="M0-8L2-2 8 0 2 2 0 8-2 2-8 0-2-2Z"/>`;
    return `<div class="gl-hero">
      <div class="gl-band"${kind ? ` data-wx="${kind}"` : ""} style="--gl-skip:${skip}s"><div class="gl-stage">
        <img class="gl-bg" src="img/growlab/banner-default.webp?v=20261218g" width="2000" height="500" alt="GROWPHY by Linkagelab">
        <img class="gl-wx" alt=""${kind ? ` src="${glSrc(kind)}"` : ""} decoding="async">
        <svg class="gl-fx" viewBox="0 0 2000 500" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <g class="gl-chars">
            <g class="gl-mole"><image href="img/growlab/mole.webp?v=20261218g" x="500" y="226" width="300" height="274"/>
              <path class="gl-glint" d="M772 296C778 302 778 310 772 316C766 310 766 302 772 296Z" fill="#fff"/></g>
            <image class="gl-peng" href="img/growlab/penguin.webp?v=20261218g" x="1188" y="222" width="220" height="278"/>
          </g>
          <g class="gl-signg" transform="translate(702 14) scale(.66) translate(-450 -22)">
              <image class="gl-letters" href="img/growlab/letters-growphy.webp?v=20261221a" x="553" y="104" width="694" height="109"/>
              <g transform="translate(778 107)"><g class="gl-sway">
                <path class="gl-stem" d="M0 1V-11" stroke="#fbf7e8" stroke-width="3.4" stroke-linecap="round" fill="none"/>
                <path class="gl-leaf gl-leaf--l" d="M0 -9C-3 -17 -13 -25 -24 -23C-23 -13 -12 -8 0 -9Z" fill="#6bb33c" stroke="#fbf7e8" stroke-width="2.4" stroke-linejoin="round"/>
                <path class="gl-leaf gl-leaf--r" d="M0 -9C3 -17 13 -25 24 -23C23 -13 12 -8 0 -9Z" fill="#6bb33c" stroke="#fbf7e8" stroke-width="2.4" stroke-linejoin="round"/>
              </g></g>
              ${star("", 746, 84)}${star("gl-spk--2", 812, 80)}${star("gl-spk--3", 778, 60)}
              <g class="gl-chalk"><rect x="-6" y="-64" width="12" height="64" rx="4" fill="#fbf7e8" stroke="#cfc8ac" stroke-width="2"/><rect x="-6" y="-18" width="12" height="18" rx="4" fill="#fff"/></g>
          </g>
          <g class="gl-logog" transform="translate(1578 20) scale(.55) translate(-553 -104)">
              <image class="gl-letters" href="img/growlab/logo-letters.webp?v=20261218g" x="543" y="94" width="714" height="129"/>
              <g transform="translate(778 107)"><g class="gl-sway">
                <path class="gl-stem" d="M0 1V-11" stroke="#14451f" stroke-width="3.6" stroke-linecap="round" fill="none"/>
                <path class="gl-leaf gl-leaf--l" d="M0 -9C-3 -17 -13 -25 -24 -23C-23 -13 -12 -8 0 -9Z" fill="#8bd13f" stroke="#14451f" stroke-width="2.6" stroke-linejoin="round"/>
                <path class="gl-leaf gl-leaf--r" d="M0 -9C3 -17 13 -25 24 -23C23 -13 12 -8 0 -9Z" fill="#8bd13f" stroke="#14451f" stroke-width="2.6" stroke-linejoin="round"/>
              </g></g>
              ${star("", 746, 84, "#ffd84d")}${star("gl-spk--2", 812, 80, "#ffd84d")}${star("gl-spk--3", 778, 60, "#ffd84d")}
              <image class="gl-sub" href="img/growlab/logo-sub.webp?v=20261218g" x="765" y="213" width="270" height="46"/>
          </g>
        </svg>
      </div></div>
      <div class="page-head dash-hello gl-hello">
        <div>
          <p class="eyebrow">Overview / ${dashToday()}</p>
          <h2>안녕하세요${nm}</h2>
          <p class="dash-hello__hi">오늘 아지트 정원은 진행 중 이슈 <b>${open}건</b>이에요.</p>
        </div>
      </div>
    </div>`;
  }
  function dashNoticeTile() {
    const list = getNotices(), latest = list[0];
    const meta = latest ? `${latest.author ? esc(latest.author) + " · " : ""}${esc(latest.date)}` : "";
    const older = list.slice(1, 3).map((n, idx) =>
      `<button class="bt-notice__old" onclick="GARDEN.noticeOpen(${idx + 1})"><span>${esc(n.date)}</span>${esc(n.text)}</button>`).join("");
    return `<div class="bt bt--s2 bt--dark">
      <span class="bt__lbl">📢 공지${meta ? " · " + meta : ""}</span>
      ${latest
        ? `<p class="bt-notice__t" onclick="GARDEN.noticeOpen(0)" title="눌러서 수정">${esc(latest.text).replace(/\n/g, "<br>")}</p>`
        : `<p class="bt-notice__t">등록된 공지사항이 없어요.</p>`}
      ${older ? `<div class="bt-notice__olds">${older}</div>` : ""}
      <div class="bt__foot bt-notice__btns">
        <button class="bt-ghost" onclick="GARDEN.noticeOpen(null)">＋ 공지 등록</button>
        ${latest ? `<button class="bt-ghost" onclick="GARDEN.noticeOpen(0)">✏️ 수정 · 이력 ${list.length}개</button>` : ""}
      </div>
    </div>`;
  }

  /* ===== 공지사항 (대시보드 상단 · 이력 누적 · 작성/수정/삭제는 제이미만) ===== */
  const NOTICE_KEY = "garden-notices";
  let _notices = null, _pushNT = null, _noticeOK = false;
  function normalizeNotices(arr) {
    return (arr || []).map((n) => ({ date: n.date || "", text: n.text || "", author: n.author || "" }));
  }
  function getNotices() {
    if (_notices) return _notices;
    try { const s = localStorage.getItem(NOTICE_KEY); if (s) _notices = normalizeNotices(JSON.parse(s)); } catch (e) {}
    if (!_notices) _notices = normalizeNotices(D.notices || []);
    return _notices;
  }
  function saveNotices() {
    try { localStorage.setItem(NOTICE_KEY, JSON.stringify(_notices)); } catch (e) {}
    pushNoticesRemote();
  }
  function pushNoticesRemote() {
    if (!_notices) return;
    clearTimeout(_pushNT);
    if (SUPA) {
      _pushNT = setTimeout(() => {
        supaReplaceAll("notices", _notices, (n) => ({ date: n.date, text: n.text, author: n.author }))
          .then(() => toast("공지사항 저장됨 ✓"))
          .catch((e) => { console.warn("[GARDEN] 공지사항 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 500);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushNT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "notices", data: _notices }) })
        .then(() => toast("공지사항을 시트로 보냈어요 ✓"))
        .catch((e) => { console.warn("[GARDEN] 공지사항 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
    }, 500);
  }
  // 공지사항 전용 비밀번호 — 다른 관리자 비밀번호와 별개(제이미만 인지)
  // window.prompt 는 일부 앱 내 브라우저에서 막혀서, 팝업 안에서 입력받는다.
  let _ntEdit = null, _noticeEditAt = 0;
  function noticePw() { return String((window.CONFIG && window.CONFIG.NOTICE_PASSWORD) || "").trim(); }
  function noticeUnlocked() { if (!noticePw()) _noticeOK = true; return _noticeOK; }
  const isoToday = () => `${_now.getFullYear()}-${_pad(_now.getMonth() + 1)}-${_pad(_now.getDate())}`;
  function reDash() { if (currentView() !== "dashboard") return; app.innerHTML = views.dashboard(); if (window.GARDEN) GARDEN.loadWeather(); }

  /* 공지 관리 팝업 — 비밀번호 · 작성/수정 · 이력(수정·삭제)을 한 창에서 */
  function noticeModalBody() {
    if (!noticeUnlocked()) {
      return `<div class="nt-lock">
        <p>공지사항 작성·수정·삭제는 제이미만 할 수 있어요.</p>
        <div class="nt-lock__row">
          <input id="nt_pw" type="password" placeholder="공지 비밀번호" autocomplete="off"
            onkeydown="if(event.key==='Enter')GARDEN.noticeUnlock()"/>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.noticeUnlock()">확인</button>
        </div>
        <p class="nt-err" id="nt_err"></p>
      </div>`;
    }
    const list = getNotices();
    const editing = _ntEdit != null && list[_ntEdit];
    const n = editing ? list[_ntEdit] : { date: isoToday(), text: "" };
    const date = /^\d{4}-\d{2}-\d{2}$/.test(n.date) ? n.date : isoToday();
    const hist = list.length
      ? list.map((x, i) => `<div class="nt-row${i === _ntEdit ? " is-on" : ""}">
          <span class="nt-row__d">${esc(x.date)}${i === 0 ? `<em>지금 보이는 공지</em>` : ""}</span>
          <span class="nt-row__t">${esc(x.text)}</span>
          <span class="nt-row__a">
            <button class="btn btn--sm" onclick="GARDEN.noticeEdit(${i})">수정</button>
            <button class="btn btn--sm btn--danger" onclick="GARDEN.noticeDelete(${i})">삭제</button>
          </span></div>`).join("")
      : `<p class="muted" style="margin:4px 0">아직 등록된 공지가 없어요.</p>`;
    return `<div class="nt-form">
        <p class="nt-mode">${editing ? `✏️ ${esc(list[_ntEdit].date)} 공지를 고치는 중` : "＋ 새 공지 쓰기"}</p>
        <label class="fld"><span>날짜</span><input id="nt_date" type="date" value="${esc(date)}"/></label>
        <label class="fld"><span>내용 *</span><textarea id="nt_text" rows="4" placeholder="근무 인원에게 전달할 공지 내용을 입력하세요">${esc(n.text)}</textarea></label>
        <div class="nt-actions">
          ${editing ? `<button class="btn btn--sm" onclick="GARDEN.noticeEdit(null)">새 공지로 바꾸기</button>` : ""}
          <span class="gmodal__spacer"></span>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.noticeSave()">${editing ? "수정 저장" : "등록"}</button>
        </div>
      </div>
      <div class="nt-hist"><p class="nt-hist__h">공지 이력 · ${list.length}개 <small>맨 위 공지가 대시보드에 보여요</small></p>${hist}</div>`;
  }
  function noticeModal() {
    return `<div class="gmodal" id="noticeModal">
      <div class="gmodal__bd" onclick="GARDEN.noticeClose()"></div>
      <div class="gmodal__card nt-card">
        <div class="gmodal__head"><h3>공지사항</h3><button class="gmodal__x" onclick="GARDEN.noticeClose()" aria-label="닫기">×</button></div>
        <div id="ntBody">${noticeModalBody()}</div>
      </div></div>`;
  }
  function reNoticeModal() {
    const b = document.getElementById("ntBody"); if (!b) return;
    b.innerHTML = noticeModalBody();
    const f = document.getElementById(noticeUnlocked() ? "nt_text" : "nt_pw"); if (f) f.focus();
  }

  /* ===== 오늘의 날씨 (경기 성남 분당구 · Open-Meteo, 매일 자동 갱신) ===== */
  const WX_KEY = "garden-weather";
  const WX_COORD = { lat: 37.3822, lon: 127.1187, name: "분당구" };
  const WX_URL =
    `https://api.open-meteo.com/v1/forecast?latitude=${WX_COORD.lat}&longitude=${WX_COORD.lon}` +
    `&current=temperature_2m,apparent_temperature,weather_code&timezone=Asia%2FSeoul`;
  const WX_DOW = ["일", "월", "화", "수", "목", "금", "토"];
  const WX_CODES = {
    0: ["☀️", "맑음"], 1: ["🌤️", "대체로 맑음"], 2: ["⛅", "구름 조금"], 3: ["☁️", "흐림"],
    45: ["🌫️", "안개"], 48: ["🌫️", "짙은 안개"],
    51: ["🌦️", "약한 이슬비"], 53: ["🌦️", "이슬비"], 55: ["🌦️", "강한 이슬비"],
    56: ["🌧️", "어는 이슬비"], 57: ["🌧️", "어는 이슬비"],
    61: ["🌧️", "약한 비"], 63: ["🌧️", "비"], 65: ["🌧️", "강한 비"],
    66: ["🌧️", "어는 비"], 67: ["🌧️", "어는 비"],
    71: ["🌨️", "약한 눈"], 73: ["🌨️", "눈"], 75: ["🌨️", "강한 눈"], 77: ["🌨️", "싸락눈"],
    80: ["🌦️", "약한 소나기"], 81: ["🌦️", "소나기"], 82: ["🌦️", "강한 소나기"],
    85: ["🌨️", "소나기눈"], 86: ["🌨️", "강한 소나기눈"],
    95: ["⛈️", "뇌우"], 96: ["⛈️", "우박 뇌우"], 99: ["⛈️", "강한 우박 뇌우"],
  };
  const wxCode = (c) => WX_CODES[c] || ["🌡️", "—"];
  const wxDate = (d) => `${_pad(d.getMonth() + 1)}.${_pad(d.getDate())} ${WX_DOW[d.getDay()]}`;

  function wxFill(cur, stale) {
    const body = document.getElementById("wxBody");
    if (!body || !cur) return;
    const [ico, label] = wxCode(cur.weather_code);
    glWeather(cur.weather_code, cur.apparent_temperature);
    const t = Math.round(cur.temperature_2m);
    const f = Math.round(cur.apparent_temperature);
    body.innerHTML = `
      <div class="wxw__left">
        <div class="wxw__temp"><span class="wxw__ico">${ico}</span><span class="wxw__deg">${t}°</span></div>
        <div class="wxw__feel">체감 ${f}° · ${label}${stale ? " ·" : ""}</div>
      </div>
      <div class="wxw__right">
        <div class="wxw__loc">📍 ${WX_COORD.name}</div>
        <div class="wxw__date">${wxDate(new Date())}</div>
      </div>`;
  }

  function wxCache() {
    try { const s = localStorage.getItem(WX_KEY); if (s) return JSON.parse(s); } catch (e) {}
    return null;
  }
  async function wxFetch() {
    const res = await fetch(WX_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("weather http " + res.status);
    const j = await res.json();
    if (!j || !j.current) throw new Error("weather bad payload");
    const rec = { cur: j.current, ts: Date.now() };
    try { localStorage.setItem(WX_KEY, JSON.stringify(rec)); } catch (e) {}
    return rec;
  }

  /* ===== 크루 로스터 상태 (localStorage 오버레이 + 시트 저장) ===== */
  const CREW_KEY = "garden-crew";
  let _crew = null, _pushCT = null;
  function normalizeCrew(arr) {
    return (arr || []).map((c) => ({
      name: c.name || "", role: c.role || "", store: c.store || "",
      status: c.status || "active", since: c.since || "", disability: c.disability || "",
      tags: Array.isArray(c.tags) ? c.tags : String(c.tags || "").split(",").map((s) => s.trim()).filter(Boolean),
      left: c.left || "", memo: c.memo || "",
      good: c.good || "", talk: c.talk || "", spot: c.spot || "", // 크루 특징: 잘하는 일 · 소통 방법 · 주로 맡는 곳
    }));
  }
  function getCrew() {
    if (_crew) return _crew;
    try { const s = localStorage.getItem(CREW_KEY); if (s) _crew = normalizeCrew(JSON.parse(s)); } catch (e) {}
    if (!_crew) _crew = normalizeCrew(D.crew || []);
    return _crew;
  }
  function saveCrew() {
    try { localStorage.setItem(CREW_KEY, JSON.stringify(_crew)); } catch (e) {}
    pushCrewRemote();
  }
  function pushCrewRemote() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK) || !_crew) return;
    clearTimeout(_pushCT);
    _pushCT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "crew", data: _crew }) }).catch((e) => console.warn("[GARDEN] 크루 시트 저장 실패:", e));
    }, 700);
  }
  function reCrew() { app.innerHTML = views.crew(); }

  // 재직 기간: 입사일(YYYY-MM[-DD]) ~ (퇴사일 또는 오늘) → "N년 M개월"
  function tenure(since, end) {
    const p = (s) => { const m = String(s || "").match(/(\d{4})[-.\/\s]*(\d{1,2})?/); return m ? { y: +m[1], m: m[2] ? +m[2] : 1 } : null; };
    const a = p(since); if (!a) return "";
    const b = end ? p(end) : { y: _now.getFullYear(), m: _now.getMonth() + 1 };
    if (!b) return "";
    let months = (b.y - a.y) * 12 + (b.m - a.m);
    if (months < 0) return "";
    const yy = Math.floor(months / 12), mm = months % 12;
    return (yy ? yy + "년 " : "") + mm + "개월";
  }

  function crewModal() {
    return `<div class="gmodal" id="crewModal">
      <div class="gmodal__bd" onclick="GARDEN.crewAddClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>크루 등록</h3><button class="gmodal__x" onclick="GARDEN.crewAddClose()">×</button></div>
        <div class="gform">
          <label class="fld"><span>이름 *</span><input id="cf_name" placeholder="이름"/></label>
          <div class="fld-row">
            <label class="fld"><span>매장</span><input id="cf_store" placeholder="예: 카카오"/></label>
            <label class="fld"><span>구분</span><input id="cf_role" placeholder="예: 8h 가드너"/></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>입사일</span><input id="cf_since" placeholder="예: 2026-07"/></label>
            <label class="fld"><span>상태</span><select id="cf_status"><option value="active">재직</option><option value="leave">휴직</option><option value="out">퇴사</option></select></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>장애유형</span><input id="cf_dis" placeholder="예: 발달장애 · 비장애"/></label>
            <label class="fld"><span>태그</span><input id="cf_tags" placeholder="쉼표로 구분"/></label>
          </div>
          <label class="fld"><span>비고</span><input id="cf_memo" placeholder="메모(선택)"/></label>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm" onclick="GARDEN.crewAddClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.crewAddSubmit()">등록</button>
        </div>
      </div></div>`;
  }

  /* ---------- 크루 로스터 매거진 · 팝업(2안 매거진 스프레드) ---------- */
  const cmDis = (c) => { const d = String(c.disability || "").trim(); return !!d && d !== "비장애"; };
  const cmDate = (v) => { const m = String(v || "").match(/(\d{4})[-.\/\s]*(\d{1,2})?[-.\/\s]*(\d{1,2})?/); return m ? new Date(+m[1], (m[2] ? +m[2] : 1) - 1, m[3] ? +m[3] : 1) : null; };
  const cmDot = (v) => { const d = cmDate(v); return d ? `${String(d.getFullYear()).slice(2)}.${_pad(d.getMonth() + 1)}.${_pad(d.getDate())}` : "—"; };
  const cmToday = () => new Date(_now.getFullYear(), _now.getMonth(), _now.getDate());
  function cmMonths(c) {
    const s = cmDate(c.since); if (!s) return 0;
    const e = (c.status === "out" && cmDate(c.left)) || cmToday();
    return Math.max(0, Math.floor((e - s) / 864e5 / 30.44));
  }
  function cmAnniv(c) {
    const s = cmDate(c.since); if (!s || c.status === "out") return null;
    const t = cmToday(); let n = 1, d;
    for (;;) { d = new Date(s.getFullYear() + n, s.getMonth(), s.getDate()); if (d >= t) break; n++; }
    const prev = new Date(s.getFullYear() + n - 1, s.getMonth(), s.getDate());
    return { d, n, left: Math.round((d - t) / 864e5), pct: Math.min(100, Math.round(((t - prev) / (d - prev)) * 100)) };
  }
  const cmTen = (m) => (m >= 12 ? `${Math.floor(m / 12)}년${m % 12 ? " " + (m % 12) + "개월" : ""}` : m ? `${m}개월` : "1개월 미만");
  const cmTags = (c) => (c.tags || []).filter((t) => t && t !== c.role);
  const CM_TRAITS = [["good", "잘하는 일"], ["talk", "소통 방법"], ["spot", "주로 맡는 곳"]];
  function crewPopHTML(i) {
    const c = getCrew()[i]; if (!c) return "";
    const working = getCrew().map((x, k) => ({ x, k })).filter(({ x }) => x.status !== "out").sort((a, b) => (a.x.status === "leave") - (b.x.status === "leave"));
    const no = c.status === "out" ? "" : `No.${String(working.findIndex(({ k }) => k === i) + 1).padStart(2, "0")} · `;
    const a = cmAnniv(c);
    const y = String(_now.getFullYear());
    const tr = getTraining().filter((r) => r.name === c.name && String(r.year) === y);
    const iss = getIssues().filter((r) => r.assignee && r.assignee.indexOf(c.name) >= 0)
      .slice().sort((p, q) => String(q.date).localeCompare(String(p.date))).slice(0, 3);
    const st = c.status === "out" ? "퇴사" : c.status === "leave" ? "휴직" : "";
    const sec = (t, h, r) => `<div class="cp-sec"><h5><span>${t}</span>${r || ""}</h5>${h}</div>`;
    const traits = `<div class="cp-trait">${CM_TRAITS.map(([k, l]) => `<div><b>${l}</b><span class="cp-in" contenteditable="true" spellcheck="false" data-ph="＋ 적어 주세요" data-k="${k}" data-i="${i}" onblur="GARDEN.crewTrait(this)" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();this.blur()}">${esc(c[k] || "")}</span></div>`).join("")}</div>`;
    const edu = `<div class="cp-edu">${EDU_TRAININGS.map((t) => { const ok = tr.some((r) => r.key === t.key); return `<span class="${ok ? "is-ok" : ""}">${esc(t.label.replace("<br>", " ").replace(" 예방", "").replace("직장내 ", ""))}</span>`; }).join("")}</div>`;
    const issH = iss.length ? `<ul class="cp-iss">${iss.map((r) => `<li><b>${esc(String(r.date).slice(5).replace("-", "/"))}</b><span>${esc([r.building, r.location].filter(Boolean).join(" "))} · ${esc(r.detail || r.category)}</span><em class="${r.status === "완료" ? "" : "is-open"}">${esc(r.status)}</em></li>`).join("")}</ul>` : `<p class="cp-empty">아직 맡은 현장 기록이 없어요</p>`;
    return `<div class="cp" id="crewPop" role="dialog" aria-modal="true" aria-label="${esc(c.name)} 크루 정보">
      <div class="cp-scrim" onclick="GARDEN.crewPopClose()"></div>
      <div class="cp-box">
        <div class="cp-lf ${c.status === "out" ? "is-out" : ""}">
          <p class="cp-k">${no}AGIT GARDEN CREW</p>
          <span class="cp-big">${cmMonths(c)}</span>
          <h2>${esc(c.name)}</h2>
          <p class="cp-mw">MONTHS WITH US · ${esc(cmDot(c.since))}~${c.status === "out" ? esc(cmDot(c.left)) : ""}</p>
          <div class="cp-meta">${st ? `<span class="cp-chip cp-chip--ink">${st}</span>` : ""}${c.role ? `<span class="cp-chip">${esc(c.role)}</span>` : ""}${c.disability ? `<span class="cp-chip">${esc(c.disability)}</span>` : ""}${cmTags(c).map((t) => `<span class="cp-chip">${esc(t)}</span>`).join("")}</div>
        </div>
        <div class="cp-rt">
          <div class="cp-top"><span class="cp-k">CREW PROFILE${c.store ? " · " + esc(c.store) : ""}</span><button class="cp-x" onclick="GARDEN.crewPopClose()" aria-label="닫기">×</button></div>
          <div class="cp-facts">
            <div><small>입사</small><b>${esc(c.since || "—")}</b></div>
            <div><small>${c.status === "out" ? "퇴사" : "근속"}</small><b>${c.status === "out" ? esc(c.left || "—") : cmTen(cmMonths(c))}</b></div>
            <div><small>${a ? `입사 ${a.n}주년 · ${a.d.getMonth() + 1}/${a.d.getDate()}` : "함께한 기간"}</small><b>${a ? (a.left === 0 ? "오늘" : "D-" + a.left) : cmTen(cmMonths(c))}</b></div>
          </div>
          ${c.memo ? `<div class="cp-memo"><small>메모</small>${esc(c.memo)}</div>` : ""}
          <div class="cp-cols">${sec("크루 특징", traits)}${sec(y + " 법정 교육", edu)}</div>
          ${sec("최근 현장 기록", issH)}
          <div class="cp-acts"><button class="btn btn--primary" onclick="GARDEN.crewPopEdit(${i})">정보 수정</button><button class="btn" onclick="GARDEN.crewPopClose();location.hash='#training'">교육 기록</button></div>
        </div>
      </div>
    </div>`;
  }
  function cpKey(ev) { if (ev.key === "Escape") GARDEN.crewPopClose(); }

  function crewDetailModal(i) {
    const c = getCrew()[i];
    if (!c) return "";
    const st = (v) => (c.status === v ? "selected" : "");
    return `<div class="gmodal" id="crewDetailModal">
      <div class="gmodal__bd" onclick="GARDEN.crewDetailClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>크루 정보</h3><button class="gmodal__x" onclick="GARDEN.crewDetailClose()">×</button></div>
        <div class="gform">
          <label class="fld"><span>이름 *</span><input id="cd_name" value="${esc(c.name)}" placeholder="이름"/></label>
          <div class="fld-row">
            <label class="fld"><span>매장</span><input id="cd_store" value="${esc(c.store)}" placeholder="예: 카카오"/></label>
            <label class="fld"><span>구분</span><input id="cd_role" value="${esc(c.role)}" placeholder="예: 8h 가드너"/></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>입사일</span><input id="cd_since" value="${esc(c.since)}" placeholder="예: 2026-07"/></label>
            <label class="fld"><span>상태</span><select id="cd_status" onchange="GARDEN.crewDetailStatusChange(this)">
              <option value="active" ${st("active")}>재직</option>
              <option value="leave" ${st("leave")}>휴직</option>
              <option value="out" ${st("out")}>퇴사</option>
            </select></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>장애유형</span><input id="cd_dis" value="${esc(c.disability)}" placeholder="예: 발달장애 · 비장애"/></label>
            <label class="fld"><span>태그</span><input id="cd_tags" value="${esc((c.tags || []).join(", "))}" placeholder="쉼표로 구분"/></label>
          </div>
          <div class="fld-row">
            <label class="fld" id="cd_left_fld" style="${c.status === "out" ? "" : "display:none"}">
              <span>퇴사일</span><input id="cd_left" value="${esc(c.left)}" placeholder="예: 2026-07"/></label>
            <label class="fld"><span>비고</span><input id="cd_memo" value="${esc(c.memo)}" placeholder="메모(선택)"/></label>
          </div>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm btn--danger" onclick="GARDEN.crewDetailDelete(${i})">삭제</button>
          <span class="gmodal__spacer"></span>
          <button class="btn btn--sm" onclick="GARDEN.crewDetailClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.crewDetailSave(${i})">저장</button>
        </div>
      </div></div>`;
  }

  /* ===== 각층 현황 (구글 드라이브) ===== */
  const FLOOR_PARENT = "1JF5VTpU-ldB2jbIZlQUBlPXYof56Bp1s";
  const FLOORS_KEY = "garden-floors-cache";
  let _floorsCache = null;
  function readFloorsCache() {
    try { const s = localStorage.getItem(FLOORS_KEY); if (s) { const o = JSON.parse(s); if (o && Array.isArray(o.floors)) return o.floors; } } catch (e) {}
    return null;
  }
  function writeFloorsCache(floors) {
    try { localStorage.setItem(FLOORS_KEY, JSON.stringify({ t: Date.now(), floors })); } catch (e) {}
  }

  function floorsRender(floors) {
    if (!floors || !floors.length) return floorsEmpty("아직 등록된 층 폴더가 없습니다.");
    const rows = floors.map((f, fi) => {
      const thumbs = (f.photos || []).slice(0, 12).map((p, pi) =>
        `<button class="flb-thumb" title="${esc(p.name)}" style="background-image:url('${p.thumb}')"
          onclick="GARDEN.flOpen(${fi},${pi})"></button>`).join("");
      const body = f.count
        ? `<div class="flb-thumbs">${thumbs}${f.count > 12 ? `<span class="flb-more">+${f.count - 12}</span>` : ""}</div>`
        : `<div class="flb-thumbs"><a class="flb-empty" href="${f.folderUrl}" target="_blank" rel="noopener">＋ 사진 추가</a></div>`;
      const date = f.photos && f.photos[0] ? f.photos[0].updated : "—";
      return `<div class="flb-row">
        <div class="flb-head"><span class="flb-name">${esc(f.name)}</span><span class="flb-count">${f.count}</span></div>
        ${body}
        <div class="flb-meta"><span class="flb-date">${esc(date)}</span>
          <a class="flb-folder" href="${f.folderUrl}" target="_blank" rel="noopener">🔗 폴더</a></div>
      </div>`;
    }).join("");
    return `<div class="fl-board">${rows}</div>`;
  }
  function floorsSkeleton() {
    return `<div class="fl-board">` + Array.from({ length: 6 }).map(() =>
      `<div class="flb-row"><div class="flb-head"><span class="fl-sk fl-sk--name"></span></div>
        <div class="fl-sk fl-sk--strip"></div><div></div></div>`).join("") + `</div>`;
  }
  function floorsEmpty(msg) {
    return `<div class="fl-empty"><p>${esc(msg)}</p>
      <a class="btn btn--sm" href="https://drive.google.com/drive/folders/${FLOOR_PARENT}" target="_blank" rel="noopener">🔗 드라이브 폴더 열기</a></div>`;
  }

  /* 라이트박스 팝업 */
  let _lb = { fi: 0, pi: 0 };
  function flPhotos(fi) { return (_floorsCache && _floorsCache[fi] && _floorsCache[fi].photos) || []; }
  function flKey(e) {
    if (e.key === "Escape") GARDEN.flClose();
    else if (e.key === "ArrowLeft") GARDEN.flNav(-1);
    else if (e.key === "ArrowRight") GARDEN.flNav(1);
  }
  function flShow() {
    const floor = _floorsCache && _floorsCache[_lb.fi];
    const ph = flPhotos(_lb.fi);
    const p = ph[_lb.pi];
    if (!floor || !p) return;
    let elm = document.getElementById("lightbox");
    if (!elm) {
      elm = document.createElement("div");
      elm.id = "lightbox"; elm.className = "lightbox";
      document.body.appendChild(elm);
      document.addEventListener("keydown", flKey);
    }
    const big = "https://drive.google.com/thumbnail?id=" + p.id + "&sz=w1600";
    const nav = ph.length > 1;
    elm.innerHTML = `
      <div class="lightbox__backdrop" onclick="GARDEN.flClose()"></div>
      <button class="lightbox__del" onclick="GARDEN.flDelete()" title="사진 삭제 (드라이브 휴지통)">🗑 삭제</button>
      <button class="lightbox__close" onclick="GARDEN.flClose()" title="닫기 (Esc)">×</button>
      ${nav ? `<button class="lightbox__nav lightbox__nav--prev" onclick="GARDEN.flNav(-1)" title="이전">‹</button>` : ""}
      <figure class="lightbox__fig">
        <img class="lightbox__img" src="${big}" alt="${esc(p.name)}"/>
        <figcaption class="lightbox__cap"><b>${esc(floor.name)}</b> · ${esc(p.name)}
          <span>${esc(p.updated)} · ${_lb.pi + 1}/${ph.length}</span>
          <a href="${p.view}" target="_blank" rel="noopener">🔗 원본 열기</a></figcaption>
      </figure>
      ${nav ? `<button class="lightbox__nav lightbox__nav--next" onclick="GARDEN.flNav(1)" title="다음">›</button>` : ""}`;
  }

  /* ===== 산업안전보건 (정기회의 · 정기 안전점검 — 시트 / 안전매뉴얼 — 드라이브) ===== */
  let _safetyCache = null; // { manual:[], folderUrl:"" }
  const SAFETY_MANUAL_LIMIT = 3;
  const SAFETY_BOARD_LIMIT = 3;
  // 목록별 "더보기" 펼침 상태
  let _safetyExpand = { manual: false, meetings: false, checks: false, incidents: false };
  function moreToggleBtn(key, total, limit) {
    if (total <= limit) return "";
    const expanded = !!_safetyExpand[key];
    return `<button class="board-more" onclick="GARDEN.safetyToggle('${key}')">${expanded ? "접기" : `더보기 (${total - limit}건 더)`}</button>`;
  }
  const extBadge = (name, mime) => {
    const m = String(name || "").match(/\.([a-zA-Z0-9]+)$/);
    if (m) return m[1].toUpperCase();
    mime = mime || "";
    if (mime.indexOf("pdf") >= 0) return "PDF";
    if (mime.indexOf("image/") === 0) return "IMG";
    if (mime.indexOf("spreadsheet") >= 0) return "XLS";
    if (mime.indexOf("document") >= 0 || mime.indexOf("word") >= 0) return "DOC";
    return "FILE";
  };
  function safetyManualBody(files, folderUrl) {
    // 파일 이름 순 정렬 (앞자리 YYMM 날짜코드 오름차순 — 2506 → 2606)
    files = (files || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "ko", { numeric: true }));
    if (!files.length) {
      return `<div class="sf-empty">
        <p>아직 등록된 안전매뉴얼이 없습니다. 드라이브 폴더에 파일을 올리면 게시판에 자동으로 추가됩니다.</p>
        <a class="btn btn--primary btn--sm" href="${folderUrl}" target="_blank" rel="noopener">＋ 매뉴얼 업로드</a>
      </div>`;
    }
    const shown = _safetyExpand.manual ? files : files.slice(0, SAFETY_MANUAL_LIMIT);
    const rows = shown.map((f) => `<div class="sf-row">
      <span class="sf-ext">${extBadge(f.name, f.mimeType)}</span>
      <span class="sf-name" title="${esc(f.name)}">${esc(f.name)}</span>
      <span class="sf-date">${esc(f.updated)}</span>
      <a class="sf-open" href="${f.view}" target="_blank" rel="noopener">🔗 열기</a>
    </div>`).join("");
    return `<div class="sf-list">${rows}</div>${moreToggleBtn("manual", files.length, SAFETY_MANUAL_LIMIT)}`;
  }
  function safetySkeleton() {
    return `<div class="sf-list">` + Array.from({ length: 2 }).map(() =>
      `<div class="sf-row"><span class="fl-sk fl-sk--name"></span><div class="fl-sk fl-sk--strip" style="flex:1;margin:0 12px"></div></div>`).join("") + `</div>`;
  }

  /* 정기회의 (게시판) */
  const SAFETY_KEY = "garden-safety-meetings";
  let _safetyMeetings = null;
  function normalizeSafetyMeetings(arr) {
    return (arr || []).map((m) => ({ date: m.date || "", org: m.org || "", title: m.title || "", attendees: m.attendees || "", link: m.link || "" }));
  }
  function getSafetyMeetings() {
    if (_safetyMeetings) return _safetyMeetings;
    try { const s = localStorage.getItem(SAFETY_KEY); if (s) _safetyMeetings = normalizeSafetyMeetings(JSON.parse(s)); } catch (e) {}
    if (!_safetyMeetings) _safetyMeetings = normalizeSafetyMeetings(D.safetyMeetings || []);
    return _safetyMeetings;
  }
  function saveSafetyMeetings() {
    try { localStorage.setItem(SAFETY_KEY, JSON.stringify(_safetyMeetings)); } catch (e) {}
    pushSafetyMeetingsRemote();
  }
  let _pushSMT = null;
  function pushSafetyMeetingsRemote() {
    if (!_safetyMeetings) return;
    clearTimeout(_pushSMT);
    if (SUPA) {
      _pushSMT = setTimeout(() => {
        supaReplaceAll("safety_meetings", _safetyMeetings, (m) => ({ date: m.date, org: m.org, title: m.title, attendees: m.attendees, link: m.link }))
          .catch((e) => { console.warn("[GARDEN] 산업안전보건 회의기록 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 700);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushSMT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "safetyMeetings", data: _safetyMeetings }) })
        .catch((e) => console.warn("[GARDEN] 산업안전보건 회의기록 저장 실패:", e));
    }, 700);
  }
  function reSafety() { app.innerHTML = views.safety(); }

  function safetyMeetingCard(m, i) {
    const [mm, dd] = (m.date || "").split("-").slice(1);
    return `<div class="tf-card">
      <div class="tf-date"><b>${mm && dd ? `${mm}/${dd}` : "—"}</b><span>${(m.date || "").slice(0, 4)}</span></div>
      <div class="tf-body">
        ${m.org ? `<span class="tf-tag">${esc(m.org)}</span>` : ""}${m.link ? `<a class="tf-link" href="${esc(m.link)}" target="_blank" rel="noopener" title="자료 링크 열기">🔗</a>` : ""}
        <p class="tf-title">${esc(m.title) || "제목 없음"}</p>
        ${m.attendees ? `<p class="tf-attendees">참석자 · ${esc(m.attendees)}</p>` : ""}
      </div>
      <div class="tf-acts">
        <button class="btn btn--sm" onclick="GARDEN.safetyMeetingOpen(${i})">수정</button>
        <button class="btn btn--sm btn--danger" onclick="GARDEN.safetyMeetingQuickDelete(${i})">삭제</button>
      </div>
    </div>`;
  }
  function safetyMeetingModal(i) {
    const isNew = i == null;
    const m = isNew ? { date: "", org: "", title: "", attendees: "", link: "" } : getSafetyMeetings()[i];
    if (!m) return "";
    return `<div class="gmodal" id="safetyMeetingModal">
      <div class="gmodal__bd" onclick="GARDEN.safetyMeetingClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>${isNew ? "회의 기록 추가" : "회의 기록 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.safetyMeetingClose()">×</button></div>
        <div class="gform">
          <div class="fld-row">
            <label class="fld"><span>회의일</span><input id="sm_date" value="${esc(m.date)}" placeholder="예: 2026-07-21"/></label>
            <label class="fld"><span>주관/협의체</span><input id="sm_org" value="${esc(m.org)}" placeholder="예: 카카오안전보건협의체"/></label>
          </div>
          <label class="fld"><span>안건</span><input id="sm_title" value="${esc(m.title)}" placeholder="예: 4월 안전보건 이슈사항 공유"/></label>
          <label class="fld"><span>참석자</span><input id="sm_attendees" value="${esc(m.attendees)}" placeholder="쉼표로 구분 (예: 제이미, 데이지)"/></label>
          <label class="fld"><span>자료 링크</span><input id="sm_link" value="${esc(m.link)}" placeholder="구글 드라이브 · 문서 URL(선택)"/></label>
        </div>
        <div class="gmodal__foot">
          ${isNew ? "" : `<button class="btn btn--sm btn--danger" onclick="GARDEN.safetyMeetingDelete(${i})">삭제</button><span class="gmodal__spacer"></span>`}
          <button class="btn btn--sm" onclick="GARDEN.safetyMeetingClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.safetyMeetingSave(${isNew ? "null" : i})">저장</button>
        </div>
      </div></div>`;
  }

  /* 정기 안전점검 (게시판) */
  const CHECK_KEY = "garden-safety-checks";
  const CHECK_RESULTS = { "양호": "var(--green)", "일부개선필요": "var(--amber)", "미흡": "var(--red)" };
  let _safetyChecks = null;
  function normalizeSafetyChecks(arr) {
    return (arr || []).map((c) => ({
      title: c.title || "", date: c.date || "", org: c.org || "", result: c.result || "양호",
      action: c.action || "", sentDate: c.sentDate || "", driveUrl: c.driveUrl || "", done: !!c.done,
    }));
  }
  function getSafetyChecks() {
    if (_safetyChecks) return _safetyChecks;
    try { const s = localStorage.getItem(CHECK_KEY); if (s) _safetyChecks = normalizeSafetyChecks(JSON.parse(s)); } catch (e) {}
    if (!_safetyChecks) _safetyChecks = normalizeSafetyChecks(D.safetyChecks || []);
    return _safetyChecks;
  }
  function saveSafetyChecks() {
    try { localStorage.setItem(CHECK_KEY, JSON.stringify(_safetyChecks)); } catch (e) {}
    pushSafetyChecksRemote();
  }
  let _pushSCT = null;
  function pushSafetyChecksRemote() {
    if (!_safetyChecks) return;
    clearTimeout(_pushSCT);
    if (SUPA) {
      _pushSCT = setTimeout(() => {
        supaReplaceAll("safety_checks", _safetyChecks, (c) => ({
          title: c.title, date: c.date, org: c.org, result: c.result, action: c.action,
          sent_date: c.sentDate, drive_url: c.driveUrl, done: !!c.done,
        })).catch((e) => { console.warn("[GARDEN] 산업안전보건 점검기록 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 700);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushSCT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "safetyChecks", data: _safetyChecks }) })
        .catch((e) => console.warn("[GARDEN] 산업안전보건 점검기록 저장 실패:", e));
    }, 700);
  }

  function safetyCheckCard(c, i) {
    const sent = c.sentDate
      ? `<span class="chk-sent chk-sent--ok">${esc(c.sentDate)}</span>`
      : `<span class="chk-sent chk-sent--warn">미송부</span>`;
    const driveBtn = c.driveUrl
      ? `<a class="btn btn--sm" href="${esc(c.driveUrl)}" target="_blank" rel="noopener">🔗 자료 링크</a>`
      : `<span class="muted" style="font-size:11px">링크 없음</span>`;
    return `<div class="chk-card">
      <div class="chk-head">
        <p class="chk-title">${esc(c.title) || "제목 없음"}</p>
        <span class="badge ${c.done ? "badge--active" : "badge--leave"}">${c.done ? "완료" : "진행중"}</span>
        <button class="btn btn--sm" onclick="GARDEN.safetyCheckOpen(${i})">수정</button>
        <button class="btn btn--sm btn--danger" onclick="GARDEN.safetyCheckQuickDelete(${i})">삭제</button>
      </div>
      <div class="chk-grid">
        <div><span class="chk-label">점검일</span><b>${esc(c.date) || "—"}</b></div>
        <div><span class="chk-label">점검지 / 기관</span><b>${esc(c.org) || "—"}</b></div>
        <div><span class="chk-label">점검 결과</span><b style="color:${CHECK_RESULTS[c.result] || "var(--ink)"}">${esc(c.result) || "—"}</b></div>
      </div>
      <div class="chk-row"><span class="chk-label">개선 사항</span><p>${esc(c.action) || "해당 없음"}</p></div>
      <div class="chk-row chk-row--sent"><span class="chk-label">개선자료 송부일</span>${sent}${driveBtn}</div>
    </div>`;
  }
  function safetyCheckModal(i) {
    const isNew = i == null;
    const c = isNew ? { title: "", date: "", org: "", result: "양호", action: "", sentDate: "", driveUrl: "", done: false } : getSafetyChecks()[i];
    if (!c) return "";
    const opt = (v) => `<option value="${v}" ${c.result === v ? "selected" : ""}>${v}</option>`;
    return `<div class="gmodal" id="safetyCheckModal">
      <div class="gmodal__bd" onclick="GARDEN.safetyCheckClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>${isNew ? "점검 기록 추가" : "점검 기록 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.safetyCheckClose()">×</button></div>
        <div class="gform">
          <label class="fld"><span>제목</span><input id="chk_title" value="${esc(c.title)}" placeholder="예: 카카오안전보건협의체"/></label>
          <div class="fld-row">
            <label class="fld"><span>점검일</span><input id="chk_date" value="${esc(c.date)}" placeholder="예: 2026-06-08"/></label>
            <label class="fld"><span>점검지 / 기관</span><input id="chk_org" value="${esc(c.org)}" placeholder="예: 카카오 켄드릭"/></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>점검 결과</span><select id="chk_result">${opt("양호")}${opt("일부개선필요")}${opt("미흡")}</select></label>
            <label class="fld"><span>진행 상태</span><select id="chk_done">
              <option value="1" ${c.done ? "selected" : ""}>완료</option>
              <option value="0" ${!c.done ? "selected" : ""}>진행중</option>
            </select></label>
          </div>
          <label class="fld"><span>개선 사항</span><input id="chk_action" value="${esc(c.action)}" placeholder="예: 안전관련 사이니지 정리 및 안전장비 관리 개선"/></label>
          <div class="fld-row">
            <label class="fld"><span>개선자료 송부일</span><input id="chk_sent" value="${esc(c.sentDate)}" placeholder="비우면 미송부로 표시"/></label>
            <label class="fld"><span>드라이브 링크</span><input id="chk_drive" value="${esc(c.driveUrl)}" placeholder="구글 드라이브 공유 링크(선택)"/></label>
          </div>
        </div>
        <div class="gmodal__foot">
          ${isNew ? "" : `<button class="btn btn--sm btn--danger" onclick="GARDEN.safetyCheckDelete(${i})">삭제</button><span class="gmodal__spacer"></span>`}
          <button class="btn btn--sm" onclick="GARDEN.safetyCheckClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.safetyCheckSave(${isNew ? "null" : i})">저장</button>
        </div>
      </div></div>`;
  }

  /* ===== 사고 대응 이력 (게시판 · 누적) ===== */
  const SIC_KEY = "garden-safety-incidents";
  const INCIDENT_TYPES = ["안전사고", "아차사고", "화재", "설비사고", "질병", "기타"];
  const INCIDENT_STATUS = ["접수", "조사중", "조치중", "완료"];
  let _safetyIncidents = null;
  function normalizeIncidents(arr) {
    return (arr || []).map((x) => ({
      date: x.date || "", type: x.type || "안전사고", place: x.place || "",
      status: x.status || "접수", resolvedDate: x.resolvedDate || "",
      content: x.content || "", action: x.action || "", memo: x.memo || "",
    }));
  }
  function getIncidents() {
    if (_safetyIncidents) return _safetyIncidents;
    try { const s = localStorage.getItem(SIC_KEY); if (s) _safetyIncidents = normalizeIncidents(JSON.parse(s)); } catch (e) {}
    if (!_safetyIncidents) _safetyIncidents = normalizeIncidents(D.safetyIncidents || []);
    return _safetyIncidents;
  }
  function saveIncidents() {
    try { localStorage.setItem(SIC_KEY, JSON.stringify(_safetyIncidents)); } catch (e) {}
    pushIncidentsRemote();
  }
  let _pushSICT = null;
  function pushIncidentsRemote() {
    if (!_safetyIncidents) return;
    clearTimeout(_pushSICT);
    if (SUPA) {
      _pushSICT = setTimeout(() => {
        supaReplaceAll("safety_incidents", _safetyIncidents, (x) => ({
          date: x.date, type: x.type, place: x.place, status: x.status,
          resolved_date: x.resolvedDate, content: x.content, action: x.action, memo: x.memo,
        })).catch((e) => { console.warn("[GARDEN] 사고 이력 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 700);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushSICT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "safetyIncidents", data: _safetyIncidents }) })
        .catch((e) => console.warn("[GARDEN] 사고 이력 저장 실패:", e));
    }, 700);
  }

  function incidentCard(x, i) {
    const done = x.status === "완료";
    return `<div class="chk-card">
      <div class="chk-head">
        <p class="chk-title">${esc(x.type)}${x.date ? ` · ${esc(x.date)}` : ""}</p>
        <span class="iss-tag ${done ? "iss-tag--done" : ""}">${esc(x.status)}</span>
        <button class="btn btn--sm" onclick="GARDEN.incidentOpen(${i})">수정</button>
        <button class="btn btn--sm btn--danger" onclick="GARDEN.incidentQuickDelete(${i})">삭제</button>
      </div>
      <div class="chk-grid">
        <div><span class="chk-label">발생일</span><b>${esc(x.date) || "—"}</b></div>
        <div><span class="chk-label">발생 장소</span><b>${esc(x.place) || "—"}</b></div>
        <div><span class="chk-label">해결일</span><b>${esc(x.resolvedDate) || "—"}</b></div>
      </div>
      <div class="chk-row"><span class="chk-label">사고 내용</span><p>${esc(x.content) || "—"}</p></div>
      ${x.action ? `<div class="chk-row"><span class="chk-label">조치 내용</span><p>${esc(x.action)}</p></div>` : ""}
      ${x.memo ? `<div class="chk-row"><span class="chk-label">비고</span><p>${esc(x.memo)}</p></div>` : ""}
    </div>`;
  }
  function incidentModal(i) {
    const isNew = i == null;
    const x = isNew ? { date: "", type: "안전사고", place: "", status: "접수", resolvedDate: "", content: "", action: "", memo: "" } : getIncidents()[i];
    if (!x) return "";
    const typeOpts = INCIDENT_TYPES.map((t) => `<option ${x.type === t ? "selected" : ""}>${t}</option>`).join("");
    const statusOpts = INCIDENT_STATUS.map((s) => `<option ${x.status === s ? "selected" : ""}>${s}</option>`).join("");
    return `<div class="gmodal" id="incidentModal">
      <div class="gmodal__bd" onclick="GARDEN.incidentClose()"></div>
      <div class="gmodal__card gmodal__card--wide">
        <div class="gmodal__head"><h3>${isNew ? "사고 이력 등록" : "사고 이력 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.incidentClose()">×</button></div>
        <div class="gform">
          <div class="fld-row fld-row--3">
            <label class="fld"><span>발생일 *</span><input id="sic_date" type="date" value="${esc(x.date)}"/></label>
            <label class="fld"><span>사고 유형 *</span><select id="sic_type">${typeOpts}</select></label>
            <label class="fld"><span>발생 장소</span><input id="sic_place" value="${esc(x.place)}" placeholder="예: 4층 북아지트"/></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>처리 상태</span><select id="sic_status">${statusOpts}</select></label>
            <label class="fld"><span>해결일</span><input id="sic_resolved" type="date" value="${esc(x.resolvedDate)}"/></label>
          </div>
          <label class="fld"><span>사고 내용 *</span><textarea id="sic_content" rows="3" placeholder="언제·어디서·무슨 일이 있었는지">${esc(x.content)}</textarea></label>
          <label class="fld"><span>조치 내용</span><textarea id="sic_action" rows="2" placeholder="어떻게 대응했는지">${esc(x.action)}</textarea></label>
          <label class="fld"><span>비고</span><input id="sic_memo" value="${esc(x.memo)}" placeholder="기타 특이사항(선택)"/></label>
        </div>
        <div class="gmodal__foot">
          ${isNew ? "" : `<button class="btn btn--sm btn--danger" onclick="GARDEN.incidentDelete(${i})">삭제</button><span class="gmodal__spacer"></span>`}
          <button class="btn btn--sm" onclick="GARDEN.incidentClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.incidentSave(${isNew ? "null" : i})">저장</button>
        </div>
      </div></div>`;
  }

  /* ===== 식물 상태 점검 ===== */
  const PL_KEY = "garden-plants";
  const PLANT_GRADES = ["A", "B", "C", "D"];
  const GRADE_COLORS = { A: "var(--green)", B: "var(--blue)", C: "var(--amber)", D: "var(--red)" };
  let _plants = null, _plantTab = "matrix", _plantRound = null, _plantAdmin = false;

  function getPlants() {
    if (_plants) return _plants;
    try { const s = localStorage.getItem(PL_KEY); if (s) _plants = JSON.parse(s); } catch (e) {}
    if (!_plants) {
      const hasSheet = D.plants && (Object.keys(D.plants.grades || {}).length || Object.keys(D.plants.issues || {}).length || (D.plants.removed || []).length);
      if (hasSheet) {
        _plants = JSON.parse(JSON.stringify(D.plants));   // 시트 데이터
      } else {
        _plants = { grades: JSON.parse(JSON.stringify(D.plantGrades || {})), issues: {}, removed: [] }; // 시드
      }
    }
    _plants.grades = _plants.grades || {};
    _plants.issues = _plants.issues || {};
    _plants.removed = _plants.removed || [];
    _plants.added = _plants.added || [];
    return _plants;
  }
  // 실제 점검 대상 구역 = 기본 설정 + 관리자 추가 − 관리자 삭제
  function activeZones() {
    const p = getPlants();
    const removed = new Set(p.removed || []);
    const map = new Map();
    (D.plantZones || []).forEach((g) => map.set(g.area, g.zones.slice()));
    (p.added || []).forEach((a) => {
      if (!a || !a.zone) return;
      const area = a.area || "추가 구역";
      if (!map.has(area)) map.set(area, []);
      const zs = map.get(area);
      if (zs.indexOf(a.zone) < 0) zs.push(a.zone);
    });
    const out = [];
    map.forEach((zones, area) => {
      const filtered = zones.filter((z) => !removed.has(z));
      if (filtered.length) out.push({ area, zones: filtered });
    });
    return out;
  }
  function savePlants() {
    try { localStorage.setItem(PL_KEY, JSON.stringify(_plants)); } catch (e) {}
    pushPlantsRemote();
  }
  let _pushPT = null;
  function pushPlantsRemote() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK) || !_plants) return;
    clearTimeout(_pushPT);
    _pushPT = setTimeout(() => {
      fetch(url, {
        method: "POST", mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "plants", data: _plants }),
      }).catch((e) => console.warn("[GARDEN] 식물점검 시트 저장 실패:", e));
    }, 700);
  }
  function gradeOf(z, r) { const p = getPlants(); return (p.grades[z] && p.grades[z][r]) || ""; }
  function issueOf(z, r) { const p = getPlants(); return (p.issues[z] && p.issues[z][r]) || ""; }
  function curRound() {
    if (_plantRound) return _plantRound;
    const rounds = D.plantRounds || [];
    const mk = (_now.getMonth() + 1) + "월";
    _plantRound = rounds.indexOf(mk) >= 0 ? mk : (rounds[rounds.length - 1] || "");
    return _plantRound;
  }
  function rePlants() { app.innerHTML = views.plants(); }

  function plantInputBody(round) {
    return activeZones().map((g) => {
      const rows = g.zones.map((z) => {
        const cur = gradeOf(z, round);
        const segs = PLANT_GRADES.map((gr) =>
          `<button class="pgrade ${cur === gr ? "is-on" : ""}" style="--gc:${GRADE_COLORS[gr]}"
            onclick="GARDEN.plantGrade('${esc(z)}','${round}','${gr}')">${gr}</button>`).join("");
        const clr = `<button class="pgrade pgrade--clr ${!cur ? "is-on" : ""}" title="미점검"
          onclick="GARDEN.plantGrade('${esc(z)}','${round}','')">—</button>`;
        return `<div class="prow prow--admin">
          <span class="prow__z">${esc(z)}</span>
          <span class="pgrades">${segs}${clr}</span>
          <input class="prow__issue" placeholder="이슈 메모 (선택)" value="${esc(issueOf(z, round))}"
            onchange="GARDEN.plantIssue('${esc(z)}','${round}',this.value)"/>
          <button class="prow__del" title="구역 삭제" onclick="GARDEN.plantZoneDelete('${esc(z)}')">×</button>
        </div>`;
      }).join("");
      const gdone = g.zones.filter((z) => gradeOf(z, round)).length;
      return `<div class="pgroup">
        <div class="pgroup__head"><span class="pgroup__name">${esc(g.area)}</span>
          <span class="pgroup__n">${gdone} / ${g.zones.length}</span></div>
        ${rows}
        <button class="prow-add" onclick="GARDEN.plantZoneAdd('${esc(g.area)}')">＋ ${esc(g.area)} 구역 추가</button>
      </div>`;
    }).join("");
  }
  function plantMatrixBody() {
    const rounds = D.plantRounds || [];
    const cr = curRound();
    const head = `<th class="pm-z">구역</th>` + rounds.map((r) =>
      `<th class="pm-r ${r === cr ? "is-cur" : ""}">${r}</th>`).join("");
    const body = activeZones().map((g) => {
      const sec = `<tr class="pm-sec"><td colspan="${rounds.length + 1}">${esc(g.area)}</td></tr>`;
      const rows = g.zones.map((z) => {
        const cells = rounds.map((r) => {
          const gr = gradeOf(z, r);
          return `<td class="pm-cell ${r === cr ? "is-cur" : ""}">${gr
            ? `<span class="pgrade-dot" style="--gc:${GRADE_COLORS[gr]}">${gr}</span>`
            : '<span class="muted">—</span>'}</td>`;
        }).join("");
        return `<tr><td class="pm-z">${esc(z)}</td>${cells}</tr>`;
      }).join("");
      return sec + rows;
    }).join("");
    return `<div class="table-wrap"><table class="grid-table pm-table">
      <thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  function plantStatsBody(round) {
    const allZones = activeZones().flatMap((g) => g.zones);
    const counts = { A: 0, B: 0, C: 0, D: 0, none: 0 };
    allZones.forEach((z) => { const gr = gradeOf(z, round); if (gr) counts[gr] = (counts[gr] || 0) + 1; else counts.none++; });
    const cards = PLANT_GRADES.map((gr) =>
      `<div class="pstat" style="--gc:${GRADE_COLORS[gr]}"><div class="pstat__g">${gr}</div>
        <div class="pstat__n">${counts[gr] || 0}<small>개</small></div></div>`).join("")
      + `<div class="pstat pstat--none"><div class="pstat__g">미점검</div>
        <div class="pstat__n">${counts.none}<small>개</small></div></div>`;
    const issues = [];
    allZones.forEach((z) => { const t = issueOf(z, round); if (t) issues.push({ z, t, g: gradeOf(z, round) }); });
    const issueHtml = issues.length
      ? issues.map((i) => `<div class="pissue"><span class="pgrade-dot" style="--gc:${GRADE_COLORS[i.g] || "var(--slate)"}">${i.g || "—"}</span>
          <b>${esc(i.z)}</b><span>${esc(i.t)}</span></div>`).join("")
      : `<p class="muted" style="margin:6px 0">기록된 이슈가 없습니다.</p>`;
    return `<div class="pstats">${cards}</div>
      <div class="dash-card" style="margin-top:16px">
        <div class="card-head"><h3>이슈 기록</h3><span class="chip-mono">${issues.length}건</span></div>
        ${issueHtml}</div>`;
  }
  function plantAdminModal() {
    return `<div class="gmodal" id="plantAdminModal">
      <div class="gmodal__bd" onclick="GARDEN.plantAdminClose()"></div>
      <div class="gmodal__card" style="max-width:340px">
        <div class="gmodal__head"><h3>관리자 인증</h3><button class="gmodal__x" onclick="GARDEN.plantAdminClose()">×</button></div>
        <div class="gform">
          <label class="fld"><span>관리자 비밀번호 (4자리)</span>
            <input id="plant_pw" class="plant-pw" type="password" inputmode="numeric" maxlength="4" placeholder="••••"
              autocomplete="off" onkeydown="if(event.key==='Enter')GARDEN.plantAdminSubmit()"/></label>
          <p class="edu-hint">점검 입력·구역 삭제는 <b>관리자</b>만 가능합니다.<br>현황 매트릭스·통계 요약은 누구나 조회할 수 있어요.</p>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm" onclick="GARDEN.plantAdminClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.plantAdminSubmit()">확인</button>
        </div>
      </div></div>`;
  }
  /* ===== 식물 이슈 관리 (칸반 · 게시판 · 상세) ===== */
  const PI_KEY = "garden-plant-issues";
  const ISS_STATUS = ["접수", "확인중", "조치중", "관찰중", "완료"];
  const ISS_URGENCY = ["일반", "주의", "긴급"];
  const ISS_BUILDINGS = ["A동", "B동", "공용부", "외부"];
  const ISS_CATEGORIES = ["미화 관련", "유지관리 관련", "병해충", "관수/급수", "시설/환경", "기타"];
  const ISS_SOURCES = ["VOK", "LKG"]; // VOK=카카오 민원 · LKG=내부 셀프 확인
  const ISSUE_DRIVE_URL = "https://drive.google.com/drive/folders/1h4a18kLTyOhLhg0FMWOUaJLtGR6R8gPr";
  let _issues = null, _issueQuery = "";
  // 채용 키트식 3단: 위쪽 탭(_issTab) · 동 필터(_issB) · 고른 이슈(_issSel = getIssues() 인덱스)
  let _issTab = "open", _issB = "전체", _issSel = null;

  function normalizeIssues(arr) {
    return (arr || []).map((x) => ({
      date: x.date || "", building: x.building || "A동", location: x.location || "",
      category: x.category || "미화 관련", detail: x.detail || "", species: x.species || "",
      urgency: x.urgency || "일반", status: x.status || "접수", assignee: x.assignee || "",
      source: x.source || "LKG", action: x.action || "", photoUrl: x.photoUrl || "", recur: !!x.recur,
      doneAt: x.doneAt || "", memo: x.memo || "",
    }));
  }
  function getIssues() {
    if (_issues) return _issues;
    try { const s = localStorage.getItem(PI_KEY); if (s) _issues = normalizeIssues(JSON.parse(s)); } catch (e) {}
    if (!_issues) _issues = normalizeIssues(D.plantIssues || []);
    return _issues;
  }
  function saveIssues() {
    try { localStorage.setItem(PI_KEY, JSON.stringify(_issues)); } catch (e) {}
    pushIssuesRemote();
  }
  let _pushIT = null;
  function pushIssuesRemote() {
    if (!_issues) return;
    clearTimeout(_pushIT);
    if (SUPA) {
      _pushIT = setTimeout(() => {
        supaReplaceAll("plant_issues", _issues, (x) => ({
          date: x.date, building: x.building, location: x.location, category: x.category,
          detail: x.detail, species: x.species, urgency: x.urgency, status: x.status,
          assignee: x.assignee, source: x.source, action: x.action, photo_url: x.photoUrl,
          recur: !!x.recur, done_at: x.doneAt, memo: x.memo,
        })).catch((e) => { console.warn("[GARDEN] 식물 이슈 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 700);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushIT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "plantIssues", data: _issues }) })
        .catch((e) => console.warn("[GARDEN] 식물 이슈 저장 실패:", e));
    }, 700);
  }
  function reIssues() { app.innerHTML = currentView() === "report" ? views.report() : views.issues(); }
  function issueTodayStr() { return `${_now.getFullYear()}-${_pad(_now.getMonth() + 1)}-${_pad(_now.getDate())}`; }
  const issOpen = (x) => x.status !== "완료";
  function issRecent(x) {
    const d = new Date(_now); d.setDate(d.getDate() - 30);
    return String(x.date || "") >= `${d.getFullYear()}-${_pad(d.getMonth() + 1)}-${_pad(d.getDate())}`;
  }
  // 같은 자리 묶기 — 띄어쓰기·'수납장/플랜트박스' 같은 군말을 빼고 동+상세구역으로 비교
  const issPlaceKey = (x) => (x.building + " " + x.location).replace(/\s+/g, "").replace(/수납장|플랜트박스|좌석|창가|특대/g, "");
  const issTag = (t) => `<span class="iss-tag">${esc(t)}</span>`;
  const issUrgText = (u) => `<span class="iss-urgtext" data-u="${esc(u)}">${esc(u)}</span>`;
  const issSrc = (s) => `<span class="iss-src iss-src--${s === "VOK" ? "vok" : "lkg"}">${esc(s || "LKG")}</span>`;

  const issMD = (d) => { const m = String(d || "").match(/\d{4}-(\d{2})-(\d{2})/); return m ? `${+m[1]}/${+m[2]}` : "—"; };
  /* 가드너 앱 현장 이슈 → 리더(대시보드 관리자) 검토 후 식물 이슈 시트에 누적
     옮긴 줄은 photoUrl 에 가드너 앱 원본 주소(?issue=id)를 넣어 두 번 들어가지 않게 함 */
  const AG_REVIEW_FROM = "2026-11-12";
  const AG_SKIP_KEY = "garden-ag-skip";
  const agIdOf = (url) => { const m = String(url || "").match(/[?&]issue=([0-9a-f-]{36})/i); return m ? m[1].toLowerCase() : ""; };
  function agImported() { const o = {}; getIssues().forEach((x, i) => { const id = agIdOf(x.photoUrl); if (id) o[id] = i; }); return o; }
  function agSkips() { try { return JSON.parse(localStorage.getItem(AG_SKIP_KEY) || "[]"); } catch (e) { return []; } }
  function agSkipSet(arr) { try { localStorage.setItem(AG_SKIP_KEY, JSON.stringify(arr)); } catch (e) {} }
  const agCanReview = () => isAdminUser() && !!(window.AGI && AGI.on());
  function agPending() {
    if (!agCanReview()) return [];
    const imp = agImported(), skip = agSkips();
    return AGI.entries().filter((e) => e.date >= AG_REVIEW_FROM && !(e.raw.id in imp) && skip.indexOf(e.raw.id) < 0);
  }
  // 옮긴 뒤 가드너 앱에서 조치 완료되면 시트 줄도 완료로 맞춤
  function agSyncDone() {
    if (!agCanReview()) return;
    const imp = agImported(), list = getIssues(); let n = 0;
    AGI.entries().forEach((e) => {
      const i = imp[e.raw.id]; if (i == null || !e.raw.done_at) return;
      const x = list[i]; if (x.status === "완료") return;
      x.status = "완료"; x.doneAt = String(e.raw.done_at).slice(0, 10);
      if (!x.action && e.raw.done_note) x.action = e.raw.done_note;
      if (!x.assignee && e.raw.done_name) x.assignee = e.raw.done_name;
      n++;
    });
    if (n) { saveIssues(); toast(`가드너 앱에서 조치 완료된 ${n}건을 완료로 바꿨어요 ✓`); }
  }
  function agReviewFormHTML(e) {
    const x = e.raw, sel = (id, opts, v) => `<select id="${id}">${opts.map((o) => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    const b = ISS_BUILDINGS.indexOf(e.b) >= 0 ? e.b : "공용부";
    return `<div class="ik-info ag-rv">
      <section><h6>링키지랩 검토</h6><p class="ik-memo">지금은 링키지랩 담당자에게만 보여요. 칸을 채우고 확인을 누르면 식물 이슈에 올라가 카카오 담당자도 보게 돼요.</p></section>
      <section class="ag-rv__f">
        <label class="fld"><span>동</span>${sel("rv_b", ISS_BUILDINGS, b)}</label>
        <label class="fld"><span>상세 구역</span><input id="rv_loc" value="${esc(e.loc === "위치 정하지 않음" ? "" : e.loc.replace(/^[AB]동\s*/, "").replace(/\s*·\s*/g, " "))}"/></label>
        <label class="fld"><span>이슈 분류</span>${sel("rv_cat", ISS_CATEGORIES, "병해충")}</label>
        <label class="fld"><span>세부 내용</span><input id="rv_detail" value="${esc(e.title)}"/></label>
        <label class="fld"><span>대상 식물</span><input id="rv_sp" placeholder="선택"/></label>
        <div class="fld-row">
          <label class="fld"><span>구분</span>${sel("rv_src", ["LKG", "VOK"], "LKG")}</label>
          <label class="fld"><span>긴급도</span>${sel("rv_urg", ISS_URGENCY, "일반")}</label>
        </div>
        <label class="fld"><span>담당자</span><input id="rv_who" value="${esc(x.done_name || x.created_name || "")}"/></label>
      </section>
      <div class="ik-acts"><button class="btn btn--primary btn--sm" onclick="GARDEN.agReviewSave('${esc(x.id)}')">확인</button><button class="btn btn--sm" onclick="GARDEN.agReviewSkip('${esc(x.id)}')">제외</button></div>
    </div>`;
  }

  // 시트 이슈 + 가드너 앱 현장 이슈를 같은 모양(entry)으로 — key: "s:시트인덱스" | "a:가드너id"
  function issEntries() {
    const s = getIssues().map((x, i) => ({
      key: "s:" + i, src: "sheet", i, raw: x, date: x.date, open: issOpen(x), b: x.building,
      loc: x.location, title: x.detail || "제목 없음", recur: x.recur, urgent: x.urgency === "긴급",
      right: issOpen(x) ? x.status : `완료 ${issMD(x.doneAt || x.date)}`, placeKey: issPlaceKey(x),
    }));
    let a = window.AGI && AGI.on() ? AGI.entries() : [];
    if (a.length) { const imp = agImported(); a = a.filter((e) => !(e.raw.id in imp) && e.date < AG_REVIEW_FROM); } // 11/12 이후 건은 검토 대기에서 확인해야 목록에 올라감
    return s.concat(a);
  }
  function issEntryMatch(e) {
    if (_issB !== "전체" && e.b !== _issB) return false;
    if (_issueQuery) {
      const hay = e.src === "sheet"
        ? [e.raw.date, e.raw.building, e.raw.location, e.raw.category, e.raw.detail, e.raw.species, e.raw.assignee, e.raw.action, e.raw.memo].join(" ").toLowerCase()
        : e.hay;
      if (!hay.includes(_issueQuery)) return false;
    }
    return true;
  }
  const issInTab = (e, tab) => tab === "open" ? e.open
    : tab === "recent" ? issRecent({ date: e.date })
    : tab === "year" ? String(e.date).startsWith(String(_now.getFullYear()))
    : tab === "ag" ? e.src === "ag"
    : tab === "review" ? false : true;
  function issTabList() {
    if (_issTab === "review") return { list: agPending().filter(issEntryMatch).sort((a, b) => String(a.date).localeCompare(String(b.date))), rest: [] };
    const all = issEntries().filter(issEntryMatch);
    const byDate = (a, b) => String(b.date).localeCompare(String(a.date));
    if (_issTab === "open") return { list: all.filter((e) => e.open).sort(byDate), rest: all.filter((e) => !e.open).sort(byDate).slice(0, 8) };
    if (_issTab === "recent" || _issTab === "ag") return { list: all.filter((e) => issInTab(e, _issTab)).sort((a, b) => (b.open - a.open) || byDate(a, b)), rest: [] };
    return { list: all.filter((e) => issInTab(e, _issTab)).sort(byDate), rest: [] };
  }
  function issRow(e) {
    const dot = e.open ? (e.urgent ? "is-urg" : "is-open") : "is-done";
    return `<button class="ik-row${e.key === _issSel ? " is-on" : ""}" onclick="GARDEN.issueSel('${e.key}')">
      <span class="ik-dot ${dot}"></span>
      <span class="ik-row__m"><b>${e.src === "ag" ? `<i class="ag-mark" title="가드너 앱">🌱</i>` : ""}${esc(e.b)} ${esc(e.loc)}</b><small>${esc(e.title)}${e.recur ? `<em>반복</em>` : ""}</small></span>
      <span class="ik-row__s">${esc(e.right)}</span></button>`;
  }
  function issListHTML() {
    const { list, rest } = issTabList();
    const shown = list.concat(rest);
    if (_issSel == null || !shown.some((e) => e.key === _issSel)) _issSel = shown.length ? shown[0].key : null;
    let h = list.length ? list.map(issRow).join("")
      : `<p class="ik-empty">${_issTab === "review" ? "검토할 현장 이슈가 없어요 👍" : _issTab === "open" ? "진행 중인 이슈가 없어요 👍" : _issTab === "ag" ? (window.AGI && AGI.on() ? "가드너 앱 이슈를 불러오고 있어요" : "위의 ‘가드너 앱 연결’을 누르면 현장 이슈가 보여요") : "해당하는 이슈가 없어요"}</p>`;
    if (rest.length) h += `<p class="ik-g">최근 완료</p>` + rest.map(issRow).join("");
    return h;
  }
  const issSelEntry = () => (_issTab === "review" ? agPending() : issEntries()).find((e) => e.key === _issSel) || null;
  // 가운데 단계 흐름: 발견 → 조치 → 완료 (지금 단계만 펼침)
  function issStepsHTML(x, i) {
    const open = issOpen(x), now = open ? 2 : 4; // 완료면 세 단계 모두 체크
    const days = x.doneAt && x.date ? Math.round((new Date(x.doneAt) - new Date(x.date)) / 864e5) : null;
    const took = days != null && days >= 0 ? (days === 0 ? "당일" : `${days}일 걸림`) : "";
    const step = (n, title, sub, body, show) => `<div class="ik-step${n < now ? " is-done" : n === now ? " is-now" : ""}">
      <span class="ik-step__n">${n < now ? "✓" : n}</span>
      <div class="ik-step__c"><div class="ik-step__t"><b>${title}</b><span>${sub}</span></div>${show ? `<div class="ik-step__b">${body}</div>` : ""}</div></div>`;
    const s1 = `<p>${esc(x.detail) || "내용 없음"}</p>
      <div class="ik-kv">${x.species ? `<span><i>대상 식물</i>${esc(x.species)}</span>` : ""}<span><i>구분</i>${x.source === "VOK" ? "VOK · 카카오 민원" : "LKG · 내부 확인"}</span></div>
      ${x.photoUrl ? `<a class="btn btn--sm ik-photo" href="${esc(x.photoUrl)}" target="_blank" rel="noopener">📷 현장 사진 열기</a>` : ""}`;
    const s2 = `<div class="ik-kv"><span><i>상태</i>${esc(x.status)}</span><span><i>담당자</i>${esc(x.assignee) || "—"}</span></div>
      ${x.action ? `<p>${esc(x.action)}</p>` : `<p class="muted">아직 적힌 조치 내용이 없어요.</p>`}
      <div class="ik-acts"><button class="btn btn--primary btn--sm" onclick="GARDEN.issueQuickDone(${i})">조치 완료</button><button class="btn btn--sm" onclick="GARDEN.issueEdit(${i})">조치 내용 쓰기</button></div>`;
    const s3 = `<div class="ik-kv"><span><i>완료일</i>${esc(x.doneAt) || "—"}</span>${took ? `<span><i>걸린 시간</i>${took}</span>` : ""}<span><i>담당자</i>${esc(x.assignee) || "—"}</span></div>
      ${x.action ? `<p>${esc(x.action)}</p>` : `<p class="muted">적힌 조치 내용이 없어요.</p>`}`;
    return step(1, "발견", `${issMD(x.date)} · 접수`, s1, open)
      + step(2, "조치", open ? "지금 진행 중" : (esc(x.assignee) || "담당자 미기재"), s2, open)
      + step(3, "완료", open ? "조치 후" : `${issMD(x.doneAt)}${took ? " · " + took : ""}`, s3, !open);
  }
  function issDetailHTML() {
    const e = issSelEntry();
    if (!e) return `<div class="ik-detail"><p class="ik-empty">왼쪽에서 이슈를 골라 주세요.</p></div>`;
    if (e.src === "ag") return AGI.detailHTML(e);
    const i = e.i, x = e.raw;
    return `<div class="ik-detail">
      <div class="ik-detail__h"><div><h3>${esc(x.detail) || "이슈"}</h3><p>${esc(x.building)} · ${esc(x.location) || "—"} · ${issMD(x.date)} 발견</p></div>
        ${issOpen(x) ? `<button class="btn btn--primary btn--sm" onclick="GARDEN.issueQuickDone(${i})">조치 완료</button>` : `<span class="ik-done">조치 완료</span>`}</div>
      ${issStepsHTML(x, i)}</div>`;
  }
  // 오른쪽 정보 칸: 위치 · 분류 태그 · 이 자리 이력 · 비고
  function issInfoHTML() {
    const e = issSelEntry();
    if (!e) return "";
    const same = issEntries().filter((y) => y.key !== e.key && y.placeKey === e.placeKey).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (_issTab === "review" && e.src === "ag") return agReviewFormHTML(e);
    if (e.src === "ag") return AGI.infoHTML(e, same);
    const i = e.i, x = e.raw;
    const urgCls = x.urgency === "긴급" ? " is-red" : x.urgency === "주의" ? " is-warn" : "";
    return `<div class="ik-info">
      <section><h6>위치</h6><div class="ik-v">${esc(x.building)}<small>${esc(x.location) || "—"}</small></div></section>
      <section><h6>이슈</h6><span class="ik-tag">${esc(x.category)}</span><span class="ik-tag${urgCls}">${esc(x.urgency)}</span><span class="ik-tag${x.source === "VOK" ? " is-blue" : ""}">${esc(x.source || "LKG")}</span>${x.recur ? `<span class="ik-tag is-warn">반복</span>` : ""}</section>
      <section><h6>이 자리 이력 · ${same.length + 1}번째</h6>${same.length
        ? `<div class="ik-hist">${same.slice(0, 6).map((y) => `<div>${esc(y.title)}<span>${issMD(y.date)}</span></div>`).join("")}${same.length > 6 ? `<div><span>외 ${same.length - 6}건</span></div>` : ""}</div>`
        : `<p class="muted ik-memo">처음 생긴 자리예요</p>`}</section>
      <section><h6>비고</h6><p class="ik-memo">${esc(x.memo) || `<span class="muted">—</span>`}</p></section>
      <div class="ik-acts"><button class="btn btn--sm" onclick="GARDEN.issueEdit(${i})">수정</button><button class="btn btn--sm btn--danger" onclick="GARDEN.issueDelete(${i})">삭제</button></div>
    </div>`;
  }
  function reIssBody() {
    const set = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
    set("ikList", issListHTML()); set("ikDetail", issDetailHTML()); set("ikInfo", issInfoHTML());
  }
  function issTabsHTML() {
    const all = issEntries();
    const yr = String(_now.getFullYear());
    const tabs = [["open", "진행 중"], ["recent", "최근 한 달"], ["year", `${yr}년`], ["all", "전체"]];
    if (agCanReview()) tabs.unshift(["review", "검토 대기"]);
    if (window.AGI && AGI.on()) tabs.push(["ag", "🌱 가드너 앱"]);
    if (window.IRP) tabs.push(["report", "📄 보고서"]); // 한 장 보고서(js/issue-report.js)
    const cnt = (k) => (k === "review" ? agPending().length : all.filter((e) => issInTab(e, k)).length);
    return tabs.map(([k, t]) => `<button class="${_issTab === k ? "is-on" : ""}${k === "review" && cnt(k) ? " is-rv" : ""}" onclick="GARDEN.issueTab('${k}')">${t}${k === "report" ? "" : `<b>${cnt(k)}</b>`}</button>`).join("");
  }

  function issueDetailModal(i) {
    const x = getIssues()[i];
    if (!x) return "";
    const row = (label, val) => `<div class="issd-row"><span class="issd-lbl">${label}</span><span class="issd-val">${val}</span></div>`;
    const done = x.status === "완료";
    return `<div class="gmodal" id="issueDetailModal">
      <div class="gmodal__bd" onclick="GARDEN.issueDetailClose()"></div>
      <div class="gmodal__card gmodal__card--wide">
        <div class="gmodal__head">
          <div class="issd-head">${issTag(x.status)}${issUrgText(x.urgency)}${x.recur ? `<span class="iss-recur-sm">반복</span>` : ""}
            <h3>${esc(x.detail) || "이슈 상세"}</h3></div>
          <button class="gmodal__x" onclick="GARDEN.issueDetailClose()">×</button>
        </div>
        <div class="issd-grid">
          ${row("발생일", esc(x.date) || "—")}
          ${row("구역", esc(x.building))}
          ${row("상세구역", esc(x.location) || "—")}
          ${row("이슈 분류", esc(x.category))}
          ${row("구분", issSrc(x.source) + (x.source === "VOK" ? " 카카오 민원" : " 내부 셀프 확인"))}
          ${row("대상 식물", esc(x.species) || "—")}
          ${row("담당자", esc(x.assignee) || "—")}
          ${row("처리 완료 일시", esc(x.doneAt) || "—")}
          ${row("재발 여부", x.recur ? "반복 이슈" : "—")}
        </div>
        ${x.action ? `<div class="issd-block"><span class="issd-lbl">조치 내용</span><p>${esc(x.action)}</p></div>` : ""}
        ${x.memo ? `<div class="issd-block"><span class="issd-lbl">비고</span><p>${esc(x.memo)}</p></div>` : ""}
        ${x.photoUrl ? `<a class="btn btn--sm issd-photo" href="${esc(x.photoUrl)}" target="_blank" rel="noopener">🔗 사진 열기</a>` : ""}
        <div class="gmodal__foot">
          <button class="btn btn--sm btn--danger" onclick="GARDEN.issueDelete(${i})">삭제</button>
          <span class="gmodal__spacer"></span>
          ${done ? "" : `<button class="btn btn--sm" onclick="GARDEN.issueQuickDone(${i})">완료 처리</button>`}
          <button class="btn btn--primary btn--sm" onclick="GARDEN.issueEdit(${i})">수정</button>
        </div>
      </div></div>`;
  }
  function issueFormModal(i) {
    const isNew = i == null;
    const x = isNew
      ? { date: "", building: "A동", location: "", category: "미화 관련", detail: "", species: "",
          urgency: "일반", status: "접수", assignee: "", source: "LKG", action: "", photoUrl: "", recur: false, doneAt: "", memo: "" }
      : getIssues()[i];
    if (!x) return "";
    const opt = (arr, cur) => arr.map((v) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
    return `<div class="gmodal" id="issueFormModal">
      <div class="gmodal__bd" onclick="GARDEN.issueClose()"></div>
      <div class="gmodal__card gmodal__card--wide">
        <div class="gmodal__head"><h3>${isNew ? "새 이슈 등록" : "이슈 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.issueClose()">×</button></div>
        <div class="gform">
          <div class="fld-row fld-row--3">
            <label class="fld"><span>발생일 *</span><input id="if_date" type="date" value="${esc(x.date)}"/></label>
            <label class="fld"><span>구역 *</span><select id="if_building">${opt(ISS_BUILDINGS, x.building)}</select></label>
            <label class="fld"><span>상세구역</span><input id="if_loc" value="${esc(x.location)}" placeholder="예: 1층 바닥 플랜트박스"/></label>
          </div>
          <div class="fld-row fld-row--3">
            <label class="fld"><span>이슈 분류 *</span><select id="if_cat">${opt(ISS_CATEGORIES, x.category)}</select></label>
            <label class="fld"><span>이슈 세부</span><input id="if_detail" value="${esc(x.detail)}" placeholder="예: 총채벌레 발생"/></label>
            <label class="fld"><span>긴급도 *</span><select id="if_urg">${opt(ISS_URGENCY, x.urgency)}</select></label>
          </div>
          <div class="fld-row fld-row--3">
            <label class="fld"><span>처리 상태 *</span><select id="if_status">${opt(ISS_STATUS, x.status)}</select></label>
            <label class="fld"><span>구분 *</span><select id="if_source">${opt(ISS_SOURCES, x.source || "LKG")}</select>
              <span class="fld-note">VOK=카카오 민원 · LKG=내부 확인</span></label>
            <label class="fld"><span>담당자</span><input id="if_assignee" value="${esc(x.assignee)}" placeholder="예: 데이지"/></label>
          </div>
          <div class="fld-row fld-row--3">
            <label class="fld"><span>대상 식물</span><input id="if_species" value="${esc(x.species)}" placeholder="예: 테이블야자"/></label>
            <label class="fld"><span>처리 완료 일시</span><input id="if_done" type="date" value="${esc(x.doneAt)}"/></label>
            <label class="fld"><span>사진 링크</span><input id="if_photo" value="${esc(x.photoUrl)}" placeholder="사진 URL(선택)"/>
              <a class="fld-hint" href="${ISSUE_DRIVE_URL}" target="_blank" rel="noopener">🔗 폴더 열기</a></label>
          </div>
          <label class="fld"><span>조치 내용</span><textarea id="if_action" rows="2" placeholder="어떻게 조치했는지 기록">${esc(x.action)}</textarea></label>
          <label class="fld"><span>비고</span><textarea id="if_memo" rows="2" placeholder="기타 특이사항">${esc(x.memo)}</textarea></label>
          <label class="fld-check"><input id="if_recur" type="checkbox" ${x.recur ? "checked" : ""}/><span>재발 · 반복 이슈로 표시</span></label>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm" onclick="GARDEN.issueClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.issueSave(${isNew ? "null" : i})">저장</button>
        </div>
      </div></div>`;
  }

  let _crewSeg = "work"; // 크루 로스터 보기: work(재직·휴직) · out · all
  const statusMap = {
    active: { cls: "badge--active", label: "재직", dot: "var(--green)" },
    leave:  { cls: "badge--leave",  label: "휴직", dot: "var(--amber)" },
    out:    { cls: "badge--out",    label: "퇴사", dot: "var(--slate)" },
  };

  /* ---------- DONUT (crew mix) ---------- */
  function donut(items) {
    const total = items.reduce((s, i) => s + i.val, 0);
    const R = 70, C = 2 * Math.PI * R;
    let offset = 0;
    const rings = items.map((i) => {
      const len = (i.val / total) * C;
      const seg = `<circle cx="95" cy="95" r="${R}" fill="none" stroke="${i.color}" stroke-width="20"
        stroke-dasharray="0 ${C}" stroke-dashoffset="${-offset}" data-len="${len}" transform="rotate(-90 95 95)"/>`;
      offset += len;
      return seg;
    }).join("");
    const legend = items.map((i) =>
      `<li class="dleg__row"><span class="dleg__dot" style="background:${i.color}"></span>
        <span class="dleg__label">${i.label}</span>
        <span class="dleg__val">${i.val}<small>명</small></span></li>`
    ).join("");
    return `
      <div class="dash-card dash-card--donut">
        <div class="card-head"><h3>크루 구성</h3><span class="asof">총 ${total}명</span></div>
        <div class="donut-wrap">
          <svg class="donut" viewBox="0 0 190 190">
            ${rings}
            <text class="donut__num" x="95" y="92" text-anchor="middle">${total}</text>
            <text class="donut__unit" x="95" y="110" text-anchor="middle">CREW</text>
          </svg>
          <ul class="dleg">${legend}</ul>
        </div>
      </div>`;
  }

  /* ---------- BARS (store sales) ---------- */
  function bars(items) {
    const rows = items.map((i) =>
      `<div class="tbar">
        <span class="tbar__label">${i.label}</span>
        <span class="tbar__track"><span class="tbar__fill" data-pct="${i.pct}" style="background:var(--accent)"></span></span>
        <span class="tbar__val">${i.val}<small>M</small></span>
      </div>`
    ).join("");
    return `
      <div class="dash-card">
        <div class="card-head"><h3>매장별 매출</h3><span class="chip-mono">7월</span><span class="asof" style="margin-left:auto">단위: 백만원</span></div>
        <div class="tbars">${rows}</div>
      </div>`;
  }

  /* ---------- SPARKLINE (week trend) ---------- */
  function spark(items) {
    const W = 520, H = 120, pad = 8;
    const max = Math.max(...items.map((i) => i.v)) * 1.15;
    const min = Math.min(...items.map((i) => i.v)) * 0.7;
    const x = (i) => pad + (i * (W - pad * 2)) / (items.length - 1);
    const y = (v) => H - pad - ((v - min) / (max - min)) * (H - pad * 2);
    const pts = items.map((i, idx) => [x(idx), y(i.v)]);
    const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const area = `${line} L${x(items.length - 1)} ${H} L${x(0)} ${H} Z`;
    const dots = pts.map((p) => `<circle class="dotp" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3"/>`).join("");
    const labels = items.map((i) => `<span>${i.d}</span>`).join("");
    return `
      <div class="dash-card">
        <div class="card-head"><h3>주간 매출 추이</h3><span class="asof">최근 7일 · 백만원</span></div>
        <svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <defs><linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity=".35"/>
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
          </linearGradient></defs>
          <path class="area" d="${area}"/>
          <path class="line" d="${line}"/>
          ${dots}
        </svg>
        <div class="spark-x">${labels}</div>
      </div>`;
  }

  /* ---------- TODAY todos ---------- */
  function todos(items) {
    const li = items.map((t) =>
      `<li class="${t.done ? "done" : ""}"><span class="todo__tick">✓</span>
        <span class="todo__time">${t.time}</span>
        <span class="todo__txt">${t.text}</span></li>`
    ).join("");
    const done = items.filter((t) => t.done).length;
    return `
      <div class="dash-card">
        <div class="card-head"><h3>오늘 할 일</h3><span class="asof">${done}/${items.length} 완료</span></div>
        <ul class="todo">${li}</ul>
      </div>`;
  }

  /* ===== 크루 교육 관리 (4대 법정의무교육 이수 · 이수증 드라이브) ===== */
  const EDU_KEY = "garden-training";
  const EDU_TRAININGS = [
    { key: "harass",     label: "성희롱<br>예방",     full: "성희롱예방교육" },
    { key: "bully",      label: "직장내<br>괴롭힘",   full: "직장내괴롭힘예방교육" },
    { key: "disability", label: "장애인<br>인식개선", full: "장애인인식개선교육" },
    { key: "privacy",    label: "개인정보<br>보호",   full: "개인정보보호교육" },
  ];
  const EDU_METHODS = ["온라인", "집합교육", "직장교육", "외부교육"];
  const EDU_DRIVE_URL = "https://drive.google.com/drive/folders/1XxOT_SdPj7ppXQE7d1hkN3X_ZnWOWwdY"; // 이수증 드라이브 폴더
  let _training = null, _eduYear = null;

  function normalizeTraining(arr) {
    return (arr || []).map((r) => ({
      name: r.name || "", key: r.key || "", year: String(r.year || ""),
      date: r.date || "", method: r.method || "", certUrl: r.certUrl || "", memo: r.memo || "",
    }));
  }
  function getTraining() {
    if (_training) return _training;
    try { const s = localStorage.getItem(EDU_KEY); if (s) _training = normalizeTraining(JSON.parse(s)); } catch (e) {}
    if (!_training) _training = normalizeTraining(D.trainingRecords || []);
    return _training;
  }
  function saveTraining() {
    try { localStorage.setItem(EDU_KEY, JSON.stringify(_training)); } catch (e) {}
    pushTrainingRemote();
  }
  let _pushTRT = null;
  function pushTrainingRemote() {
    if (!_training) return;
    clearTimeout(_pushTRT);
    if (SUPA) {
      _pushTRT = setTimeout(() => {
        supaReplaceAll("training_records", _training, (r) => ({
          name: r.name, key: r.key, year: r.year, date: r.date, method: r.method, cert_url: r.certUrl, memo: r.memo,
        })).catch((e) => { console.warn("[GARDEN] 크루 교육 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 700);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushTRT = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "trainingRecords", data: _training }) })
        .catch((e) => console.warn("[GARDEN] 크루 교육 저장 실패:", e));
    }, 700);
  }
  function reTraining() { app.innerHTML = views.training(); }
  function eduCurYear() { return _eduYear || String(_now.getFullYear()); }
  function eduYears() {
    const set = {};
    getTraining().forEach((r) => { if (r.year) set[r.year] = 1; });
    const cy = _now.getFullYear();
    for (let y = cy; y >= cy - 2; y--) set[String(y)] = 1;
    return Object.keys(set).sort((a, b) => b - a);
  }
  function eduCrew() { return getCrew().filter((c) => c.status !== "out"); }
  function eduRecOf(name, key, year) {
    return getTraining().find((r) => r.name === name && r.key === key && String(r.year) === String(year)) || null;
  }

  function trainingModal(name, key) {
    const year = eduCurYear();
    const existing = (name && key) ? eduRecOf(name, key, year) : null;
    const r = existing || { name: name || "", key: key || "", date: "", method: "", certUrl: "", memo: "" };
    const crewOpts = ['<option value="">크루 선택</option>']
      .concat(eduCrew().map((c) => `<option value="${esc(c.name)}" ${c.name === r.name ? "selected" : ""}>${esc(c.name)}</option>`)).join("");
    const trainOpts = EDU_TRAININGS.map((t) => `<option value="${t.key}" ${t.key === r.key ? "selected" : ""}>${t.full}</option>`).join("");
    const methodOpts = ['<option value="">방식 선택</option>']
      .concat(EDU_METHODS.map((m) => `<option ${m === r.method ? "selected" : ""}>${m}</option>`)).join("");
    const isEdit = !!existing;
    return `<div class="gmodal" id="trainingModal">
      <div class="gmodal__bd" onclick="GARDEN.trainingClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>${isEdit ? "이수 기록 수정" : "이수 기록 추가"}</h3>
          <button class="gmodal__x" onclick="GARDEN.trainingClose()">×</button></div>
        <div class="gform">
          <div class="fld-row">
            <label class="fld"><span>가드너 *</span><select id="tf_name">${crewOpts}</select></label>
            <label class="fld"><span>교육 *</span><select id="tf_key">${trainOpts}</select></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>이수일 *</span><input id="tf_date" type="date" value="${esc(r.date)}"/></label>
            <label class="fld"><span>교육 방식</span><select id="tf_method">${methodOpts}</select></label>
          </div>
          <label class="fld"><span>비고</span><input id="tf_memo" value="${esc(r.memo)}" placeholder="메모(선택)"/>
            ${EDU_DRIVE_URL ? `<a class="fld-hint" href="${EDU_DRIVE_URL}" target="_blank" rel="noopener">🔗 이수증 폴더 열기</a>` : ""}</label>
          <p class="edu-hint">이수일을 비우고 저장하면 <b>미이수</b>로 처리됩니다 · 기준 연도: <b>${year}</b></p>
        </div>
        <div class="gmodal__foot">
          ${isEdit ? `<button class="btn btn--sm btn--danger" onclick="GARDEN.trainingDelete()">미이수 처리</button><span class="gmodal__spacer"></span>` : ""}
          <button class="btn btn--sm" onclick="GARDEN.trainingClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.trainingSave()">저장</button>
        </div>
      </div></div>`;
  }

  /* ===== 운영 정산 관리 (비용 집행 원장 · 명세서 드라이브) ===== */
  const STL_KEY = "garden-settlement";
  const STL_PLACES = ["카카오", "아지뜰", "기타"]; // 장소
  const STL_CATEGORIES = ["식물 구매", "자재비", "인건비", "유지보수", "시설/공사", "기타"]; // 유형(구분)
  const STL_STATUS = ["예정", "청구", "정산완료"];
  const SETTLE_DRIVE_URL = ""; // 명세서 드라이브 폴더 (별도 생성 예정 — URL 받으면 연결)
  let _settle = null, _settlePlace = "all", _settleQuery = "";

  function normalizeSettle(arr) {
    return (arr || []).map((x) => ({
      date: x.date || "", place: x.place || "", category: x.category || "기타", title: x.title || "",
      vendor: x.vendor || "", amount: Number(x.amount) || 0, status: x.status || "예정",
      paidDate: x.paidDate || "", statementUrl: x.statementUrl || "", photoUrl: x.photoUrl || "", memo: x.memo || "",
    }));
  }
  function getSettle() {
    if (_settle) return _settle;
    try { const s = localStorage.getItem(STL_KEY); if (s) _settle = normalizeSettle(JSON.parse(s)); } catch (e) {}
    if (!_settle) _settle = normalizeSettle(D.settlement || []);
    return _settle;
  }
  function saveSettle() {
    try { localStorage.setItem(STL_KEY, JSON.stringify(_settle)); } catch (e) {}
    pushSettleRemote();
  }
  let _pushSTL = null;
  function pushSettleRemote() {
    if (!_settle) return;
    clearTimeout(_pushSTL);
    if (SUPA) {
      _pushSTL = setTimeout(() => {
        supaReplaceAll("settlement", _settle, (x) => ({
          date: x.date, place: x.place, category: x.category, title: x.title, vendor: x.vendor,
          amount: x.amount, status: x.status, paid_date: x.paidDate,
          statement_url: x.statementUrl, photo_url: x.photoUrl, memo: x.memo,
        })).catch((e) => { console.warn("[GARDEN] 정산 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
      }, 700);
      return;
    }
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    _pushSTL = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "settlement", data: _settle }) })
        .catch((e) => console.warn("[GARDEN] 정산 저장 실패:", e));
    }, 700);
  }
  function reSettle() { app.innerHTML = currentView() === "report" ? views.report() : views.settlement(); }
  const won = (n) => "₩" + (Number(n) || 0).toLocaleString("en-US");
  function settleMatch(x) {
    if (_settlePlace !== "all" && x.place !== _settlePlace) return false;
    if (_settleQuery) {
      const hay = [x.date, x.place, x.category, x.title, x.vendor, x.status, x.memo].join(" ").toLowerCase();
      if (hay.indexOf(_settleQuery) < 0) return false;
    }
    return true;
  }
  function settleRows() {
    const list = getSettle().map((x, i) => ({ x, i })).filter(({ x }) => settleMatch(x))
      .sort((a, b) => (a.x.date < b.x.date ? 1 : -1));
    if (!list.length) return `<tr><td colspan="9" class="stl-empty">등록된 정산 내역이 없습니다.</td></tr>`;
    return list.map(({ x, i }) => {
      const done = x.status === "정산완료";
      const stmt = x.statementUrl
        ? `<a class="stl-stmt" href="${esc(x.statementUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🔗 명세서</a>`
        : `<span class="muted" style="font-size:11px">—</span>`;
      const photo = x.photoUrl
        ? `<a class="stl-photo" href="${esc(x.photoUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">📷 사진</a>`
        : `<span class="muted" style="font-size:11px">—</span>`;
      return `<tr onclick="GARDEN.settleOpen(${i})">
        <td class="mono">${esc(x.date) || "—"}</td>
        <td>${esc(x.place) || "—"}</td>
        <td>${esc(x.category)}</td>
        <td class="stl-title">${esc(x.title) || "—"}</td>
        <td>${esc(x.vendor) || "—"}</td>
        <td class="stl-amt">${won(x.amount)}</td>
        <td><span class="iss-tag ${done ? "iss-tag--done" : ""}">${esc(x.status)}</span></td>
        <td>${stmt}</td>
        <td>${photo}</td>
      </tr>`;
    }).join("");
  }
  function settleModal(i) {
    const isNew = i == null;
    const x = isNew ? { date: "", place: "카카오", category: "식물 구매", title: "", vendor: "", amount: "", status: "예정", paidDate: "", statementUrl: "", photoUrl: "", memo: "" } : getSettle()[i];
    if (!x) return "";
    const placeOpts = STL_PLACES.map((p) => `<option ${x.place === p ? "selected" : ""}>${p}</option>`).join("");
    const catOpts = STL_CATEGORIES.map((c) => `<option ${x.category === c ? "selected" : ""}>${c}</option>`).join("");
    const stOpts = STL_STATUS.map((s) => `<option ${x.status === s ? "selected" : ""}>${s}</option>`).join("");
    return `<div class="gmodal" id="settleModal">
      <div class="gmodal__bd" onclick="GARDEN.settleClose()"></div>
      <div class="gmodal__card gmodal__card--wide">
        <div class="gmodal__head"><h3>${isNew ? "정산 등록" : "정산 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.settleClose()">×</button></div>
        <div class="gform">
          <div class="fld-row fld-row--3">
            <label class="fld"><span>작업일 *</span><input id="st_date" type="date" value="${esc(x.date)}"/></label>
            <label class="fld"><span>장소 *</span><select id="st_place">${placeOpts}</select></label>
            <label class="fld"><span>구분 *</span><select id="st_cat">${catOpts}</select></label>
          </div>
          <label class="fld"><span>작업 내용 *</span><input id="st_title" value="${esc(x.title)}" placeholder="예: 4층 북아지트 관엽 교체"/></label>
          <div class="fld-row">
            <label class="fld"><span>거래처</span><input id="st_vendor" value="${esc(x.vendor)}" placeholder="업체/거래처명"/></label>
            <label class="fld"><span>비용(원) *</span><input id="st_amount" type="number" inputmode="numeric" value="${x.amount === "" ? "" : esc(x.amount)}" placeholder="0"/></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>정산 상태</span><select id="st_status">${stOpts}</select></label>
            <label class="fld"><span>정산일</span><input id="st_paid" type="date" value="${esc(x.paidDate)}"/></label>
          </div>
          <label class="fld"><span>명세서 링크</span><input id="st_stmt" value="${esc(x.statementUrl)}" placeholder="구글 드라이브 명세서 파일 URL"/>
            ${SETTLE_DRIVE_URL ? `<a class="fld-hint" href="${SETTLE_DRIVE_URL}" target="_blank" rel="noopener">🔗 명세서 폴더 열기</a>` : ""}</label>
          <label class="fld"><span>작업 사진 링크</span><input id="st_photo" value="${esc(x.photoUrl)}" placeholder="구글 드라이브 사진(폴더) URL"/></label>
          <label class="fld"><span>비고</span><input id="st_memo" value="${esc(x.memo)}" placeholder="기타 특이사항(선택)"/></label>
        </div>
        <div class="gmodal__foot">
          ${isNew ? "" : `<button class="btn btn--sm btn--danger" onclick="GARDEN.settleDelete(${i})">삭제</button><span class="gmodal__spacer"></span>`}
          <button class="btn btn--sm" onclick="GARDEN.settleClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.settleSave(${isNew ? "null" : i})">저장</button>
        </div>
      </div></div>`;
  }

  /* ===== 월간리포트 — 카카오–링키지랩 월간 리뷰 (게시판/스레드) ===== */
  const MR_KEY = "garden-monthly";
  // 카카오–링키지랩 월간 리뷰 자료 공유 드라이브 폴더
  const MONTHLY_DRIVE_URL = "https://drive.google.com/drive/folders/1NR4Rf8-NdkNhjNXmDU9PxzuCzCr9sQpm";
  // 카카오 담당자 코멘트 작성 권한 — 이 이름으로 로그인한 계정만 코멘트 등록/수정/삭제 가능
  const KAKAO_EDITORS = ["카렌", "조지"];
  let _monthly = null, _pushMR = null;

  // 로그인 계정명(입장 게이트에서 저장) — 코멘트 작성자 식별
  function currentUser() { try { return (localStorage.getItem("garden-entry-who") || "").trim(); } catch (e) { return ""; } }
  // 코멘트: 카카오 담당자(조지·카렌) + 관리자(제이미·링키지랩)가 같은 화면으로 남김
  function canComment() { const u = currentUser(); return KAKAO_EDITORS.some((n) => u.indexOf(n) >= 0) || isAdminUser(); }
  function isKakaoName(n) { n = String(n || ""); return !n || n === "카카오" || KAKAO_EDITORS.some((k) => n.indexOf(k) >= 0); }
  function isAdminUser() { const u = currentUser(); return u === "관리자" || u.indexOf("제이미") >= 0 || u.indexOf("링키지랩") >= 0; }
  function authorHue(name) {
    name = name || "";
    if (name.indexOf("카렌") >= 0) return "#ffe600";   // 카카오 옐로우
    if (name.indexOf("조지") >= 0) return "#8ab4ff";   // 스카이
    if (name.indexOf("제이미") >= 0 || name.indexOf("링키지랩") >= 0 || name === "관리자") return "var(--accent)";
    return "#c9a6ff";
  }
  function authorInitial(name) { return (String(name || "?").trim().charAt(0)) || "?"; }

  function normalizeMonthly(arr) {
    return (arr || []).map((x) => {
      let comments = Array.isArray(x.comments) ? x.comments : [];
      if (!comments.length && typeof x.commentsJson === "string" && x.commentsJson) {
        try { const p = JSON.parse(x.commentsJson); if (Array.isArray(p)) comments = p; } catch (e) {}
      }
      // 구버전(단일 코멘트 필드) 데이터 이전
      if (!comments.length && x.kakaoComment) comments.push({ author: x.kakaoAuthor || "카카오", text: x.kakaoComment, at: x.kakaoAt || "" });
      if (!comments.length && x.lkgComment) comments.push({ author: "링키지랩", text: x.lkgComment, at: "" });
      comments = comments.map((c) => ({ author: c.author || "", text: c.text || "", at: c.at || "", hearts: Array.isArray(c.hearts) ? c.hearts.filter(Boolean) : [] }));
      let minutes = Array.isArray(x.minutes) ? x.minutes : [];
      if (!minutes.length && typeof x.minutesJson === "string" && x.minutesJson) {
        try { const p = JSON.parse(x.minutesJson); if (Array.isArray(p)) minutes = p; } catch (e) {}
      }
      minutes = normalizeMinutes(minutes);
      return {
        month: x.month || "", meetingDate: x.meetingDate || "", attendees: x.attendees || "",
        issues: x.issues || "", docUrl: x.docUrl || "", comments, minutes,
      };
    });
  }
  function mrUid() { return "m" + Math.random().toString(36).slice(2, 9); }
  function normalizeMinutes(arr) {
    return (Array.isArray(arr) ? arr : []).map((m) => ({
      id: m.id || mrUid(), title: m.title || "", at: m.at || "", raw: m.raw || "",
      summary: Array.isArray(m.summary) ? m.summary : [],
      decisions: Array.isArray(m.decisions) ? m.decisions : [],
      actions: Array.isArray(m.actions) ? m.actions : [],
    }));
  }
  // ── 확인 하트: 링키지랩(제이미·엘리)만 코멘트에 "확인" 표식을 남길 수 있음
  const ACK_USERS = ["제이미", "링키지랩", "엘리", "관리자"];
  function canAck() { const u = currentUser(); return ACK_USERS.some((n) => u.indexOf(n) >= 0); }
  function getMonthly() {
    if (_monthly) return _monthly;
    try { const s = localStorage.getItem(MR_KEY); if (s) _monthly = normalizeMonthly(JSON.parse(s)); } catch (e) {}
    if (!_monthly) _monthly = normalizeMonthly(D.monthlyReports || []);
    return _monthly;
  }
  function saveMonthly() {
    try { localStorage.setItem(MR_KEY, JSON.stringify(_monthly)); } catch (e) {}
    pushMonthlyRemote();
  }
  function pushMonthlyRemote() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK) || !_monthly) return;
    clearTimeout(_pushMR);
    _pushMR = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "monthlyReports", data: _monthly }) })
        .then(() => toast("월간리포트 시트에 저장됨 ✓"))
        .catch((e) => { console.warn("[GARDEN] 월간리포트 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
    }, 600);
  }
  function reMonthly() { app.innerHTML = views.monthly(); }
  // 정렬 인덱스(최신월 우선)와 원본 배열 인덱스를 매핑
  function monthlyOrder() {
    return getMonthly().map((x, i) => ({ x, i }))
      .sort((a, b) => (a.x.month < b.x.month ? 1 : a.x.month > b.x.month ? -1 : 0));
  }
  // "YYYY-MM" → { yr:"2026", mo:"08" }
  function ymParts(m) {
    const mm = String(m || "").match(/^(\d{4})-(\d{2})$/);
    return mm ? { yr: mm[1], mo: mm[2] } : { yr: "----", mo: "--" };
  }
  // 미팅일 "2026-08-14" → "08.14"
  function meetShort(d) {
    const mm = String(d || "").match(/^\d{4}-(\d{2})-(\d{2})$/);
    return mm ? `${mm[1]}.${mm[2]}` : (d || "");
  }

  // 확인 하트 버튼 (제이미·엘리가 "확인했다" 표식 → 누르면 숫자가 뜸)
  function heartBtn(c, i, ci) {
    const hearts = Array.isArray(c.hearts) ? c.hearts : [];
    const on = hearts.indexOf(currentUser()) >= 0;
    const n = hearts.length;
    const who = n ? hearts.join(" · ") + " 확인" : "확인 표시하기";
    return `<button class="mr-heart${on ? " is-on" : ""}${canAck() ? "" : " is-ro"}" data-i="${i}" data-ci="${ci}"
      title="${esc(who)}" aria-label="${esc(who)}" onclick="GARDEN.mrHeart(${i},${ci})">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.7l-1.4-1.3C5.4 14.7 2 11.6 2 7.9 2 5.1 4.2 3 6.9 3c1.6 0 3.1.7 4.1 1.9l1 1.2 1-1.2C14 3.7 15.5 3 17.1 3 19.8 3 22 5.1 22 7.9c0 3.7-3.4 6.8-8.6 11.5L12 20.7z"/></svg>
      <span class="mr-heart__n"${n ? "" : " hidden"}>${n}</span>
    </button>`;
  }

  // 하트 버튼 DOM 을 재렌더 없이 즉시 갱신 (입력 중인 회의록 초안 보호)
  function updateHeartBtn(btn, hearts) {
    hearts = Array.isArray(hearts) ? hearts : [];
    const on = hearts.indexOf(currentUser()) >= 0;
    const n = hearts.length;
    btn.classList.toggle("is-on", on);
    const who = n ? hearts.join(" · ") + " 확인" : "확인 표시하기";
    btn.title = who; btn.setAttribute("aria-label", who);
    const nEl = btn.querySelector(".mr-heart__n");
    if (nEl) { nEl.textContent = n; nEl.hidden = !n; }
    btn.classList.remove("is-pop"); void btn.offsetWidth; btn.classList.add("is-pop");
  }

  // 코멘트 한 줄
  function commentRow(c, i, ci) {
    const mine = c.author && c.author === currentUser();
    const canDel = mine || isAdminUser();
    const hue = authorHue(c.author);
    return `<li class="mr-cmt" style="--hue:${hue}">
      <div class="mr-cmt__body">
        <div class="mr-cmt__meta">
          <span class="mr-cmt__dot" aria-hidden="true"></span>
          <b class="mr-cmt__who">${esc(c.author) || "익명"}</b>
          ${c.at ? `<span class="mr-cmt__at">${esc(c.at)}</span>` : ""}
          ${heartBtn(c, i, ci)}
          ${canDel ? `<button class="mr-cmt__x" title="코멘트 삭제" onclick="GARDEN.mrCommentDel(${i},${ci})">삭제</button>` : ""}
        </div>
        <div class="mr-cmt__text${canDel ? " is-editable" : ""}"${canDel ? ` contenteditable="true" spellcheck="false" data-i="${i}" data-ci="${ci}" onblur="GARDEN.mrCommentEdit(this)"` : ""}>${esc(c.text)}</div>
      </div>
    </li>`;
  }

  // 월간 리뷰 게시판 한 건(스레드)
  function monthlyPost(x, i, idx) {
    const p = ymParts(x.month);
    const comments = (x.comments || []).map((c, ci) => commentRow(c, i, ci)).join("");
    const composer = canComment()
      ? `<div class="mr-compose" style="--hue:${authorHue(currentUser())}">
          <input class="mr-compose__in" id="mr_cin_${i}" placeholder="${esc(currentUser())}(으)로 코멘트 남기기 — Enter"
                 onkeydown="if(event.key==='Enter'){event.preventDefault();GARDEN.mrCommentAdd(${i})}"/>
          <button class="mr-compose__go" onclick="GARDEN.mrCommentAdd(${i})" title="등록">↵</button>
        </div>`
      : `<p class="mr-compose__lock">카카오 담당자(${KAKAO_EDITORS.join(" · ")})로 로그인하면 코멘트를 남길 수 있어요.</p>`;
    return `<article class="mr-post" style="--d:${idx}">
      <div class="mr-post__spine" aria-hidden="true"><span class="mr-post__node"></span></div>
      <div class="mr-post__main">
        <header class="mr-post__head">
          <div class="mr-post__date">
            <span class="mr-post__mo">${p.mo}</span>
            <span class="mr-post__yr">${p.yr}</span>
          </div>
          <div class="mr-post__meta">
            <label class="mr-meet"><span class="mr-meet__ic">미팅</span>
              <input type="date" class="mr-meet__in" value="${esc(x.meetingDate)}" data-i="${i}" onchange="GARDEN.mrField(this,'meetingDate')"/></label>
            <label class="mr-att"><span class="mr-att__ic">참석</span>
              <input type="text" class="mr-att__in" value="${esc(x.attendees)}" placeholder="참석자 입력" data-i="${i}" onblur="GARDEN.mrField(this,'attendees')"/></label>
          </div>
          <div class="mr-post__ctl">
            ${minutesBtn(x, i)}
            <button class="mr-post__edit" title="리뷰 정보 수정 (월·미팅일·참석자)" onclick="GARDEN.monthlyEditOpen(${i})">✎</button>
            <button class="mr-post__del" title="이 리뷰 삭제" onclick="GARDEN.mrDelete(${i})">✕</button>
          </div>
        </header>

        <div class="mr-issue">
          <span class="mr-issue__lbl">이슈</span>
          <div class="mr-issue__val" contenteditable="true" spellcheck="false" data-i="${i}"
               data-ph="이슈·특이사항을 입력하세요 (없으면 비워두세요)"
               onblur="GARDEN.mrField(this,'issues')">${esc(x.issues)}</div>
        </div>

        <div class="mr-thread">
          <div class="mr-thread__bar"><span class="mr-thread__lbl">카카오 담당자 코멘트</span>
            <span class="mr-thread__n">${(x.comments || []).length}</span></div>
          ${comments ? `<ul class="mr-cmts">${comments}</ul>` : `<p class="mr-thread__empty">아직 코멘트가 없어요.</p>`}
          ${composer}
        </div>
      </div>
    </article>`;
  }

  /* ===== 월간 리뷰 보드 v2 (2026-11-08) — 왼쪽 세로 타임라인 + 고른 달 카드 · 월간 리포트 팝업(안에 리뷰+리포트 PDF) ===== */
  let _mbSel = "", _mbIssEdit = -1;
  function mbList() { return getMonthly().map((x, i) => ({ x, i })).sort((a, b) => (a.x.month < b.x.month ? 1 : a.x.month > b.x.month ? -1 : 0)); }
  function mbCur() {
    const L = mbList(); if (!L.length) return null;
    return L.find((o) => o.x.month === _mbSel) || L[0];
  }
  function mbIssItems(t) { return String(t || "").split(/\n+|\s+,\s*/).map((v) => v.trim()).filter(Boolean); }
  function mbNextYm(ym) { const m = String(ym).match(/^(\d{4})-(\d{2})$/); if (!m) return ""; const t = rpShift(+m[1], +m[2], 1); return rpYm(t.y, t.m); }
  function mbTimeline(cur) {
    const L = mbList(); if (!L.length) return "";
    const nxP = ymParts(mbNextYm(L[0].x.month));
    let yr = nxP.yr;
    let html = '<nav class="mb-tl" aria-label="리뷰 월 선택"><div class="mb-tl__yr">' + yr + '</div><div class="mb-tl__ln">';
    html += `<button type="button" class="mb-tl__it is-next" onclick="GARDEN.monthlyAddOpen()" title="다음 달 리뷰 열기"><b>${+nxP.mo}월</b><small>리뷰 열기</small></button>`;
    L.forEach(({ x }) => {
      const p = ymParts(x.month);
      if (p.yr !== yr) { yr = p.yr; html += '</div><div class="mb-tl__yr">' + yr + '</div><div class="mb-tl__ln">'; }
      const n = (x.comments || []).length, on = cur && cur.x.month === x.month;
      html += `<button type="button" class="mb-tl__it${n ? " is-done" : ""}${on ? " is-on" : ""}" onclick="GARDEN.mbSel('${esc(x.month)}')"${on ? ' aria-current="true"' : ""}>`
        + `<b>${+p.mo}월</b><small>${x.meetingDate ? "미팅 " + esc(meetShort(x.meetingDate)) : "미팅 미정"}</small>${n ? `<span class="mb-tl__n">${n}</span>` : ""}</button>`;
    });
    return html + "</div></nav>";
  }
  const MB_IC_GO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  let _mbCmpOpen = -1, _mbCmEdit = "";
  function mbFeedback(x, i) {
    const cm = x.comments || [], me = currentUser(), mo = +ymParts(x.month).mo;
    const list = cm.length ? `<div class="mb-fb">${cm.map((c, ci) => {
      const mine = !!c.author && c.author === me, canDel = mine || isAdminUser();
      if (mine && _mbCmEdit === i + ":" + ci) {
        return `<div class="mb-cbox is-edit">
          <div class="mb-cbox__top"><span class="mb-who${isKakaoName(c.author) ? "" : " is-lk"}">${esc(c.author)}</span><span class="mb-cbox__t">코멘트 수정</span></div>
          <textarea class="mb-cbox__ta" id="mb_ce_${i}_${ci}" rows="${Math.min(14, Math.max(4, Math.ceil(String(c.text).length / 34) + String(c.text).split(String.fromCharCode(10)).length))}"
            onkeydown="if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();GARDEN.mbCmEditSave(${i},${ci})}else if(event.key==='Escape'){GARDEN.mbCmEditCancel()}">${esc(c.text)}</textarea>
          <div class="mb-cbox__bot"><span class="mb-cbox__hint">줄바꿈 Shift + Enter · 저장 Enter</span><span class="mb-sp"></span>
            <button class="mb-btn" onclick="GARDEN.mbCmEditCancel()">취소</button>
            <button class="mb-go" onclick="GARDEN.mbCmEditSave(${i},${ci})" aria-label="수정 저장">${MB_IC_GO}</button></div>
        </div>`;
      }
      return `<blockquote class="mb-q">
        <div class="mb-q__t">${esc(c.text)}</div>
        <footer><span class="mb-who${isKakaoName(c.author) ? "" : " is-lk"}">${esc(c.author) || "카카오"}</span>${c.at ? `<span class="mb-at">${esc(meetShort(c.at) || c.at)}</span>` : ""}${heartBtn(c, i, ci)}
          ${mine ? `<button class="mb-q__a" onclick="GARDEN.mbCmEdit(${i},${ci})">수정</button>` : ""}
          ${canDel ? `<button class="mb-q__a is-del" onclick="GARDEN.mrCommentDel(${i},${ci})">삭제</button>` : ""}</footer>
      </blockquote>`;
    }).join("")}</div>` : `<p class="mb-empty">아직 코멘트가 없어요.</p>`;
    let composer;
    if (!canComment()) composer = `<p class="mb-lock">카카오 담당자(${KAKAO_EDITORS.join(" · ")})와 관리자가 로그인하면 코멘트를 남길 수 있어요.</p>`;
    else if (_mbCmpOpen === i) composer = `<div class="mb-cbox">
        <div class="mb-cbox__top"><span class="mb-who${isKakaoName(me) ? "" : " is-lk"}">${esc(me)}</span><span class="mb-cbox__t">${mo}월 리뷰 코멘트</span></div>
        <textarea class="mb-cbox__ta" id="mr_cin_${i}" rows="4" placeholder="${mo}월 운영 리뷰에 대한 코멘트를 적어 주세요"
          onkeydown="if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();GARDEN.mbCmtSend(${i})}else if(event.key==='Escape'){GARDEN.mbCmpClose()}"></textarea>
        <div class="mb-cbox__bot"><span class="mb-cbox__hint">줄바꿈 Shift + Enter · 보내기 Enter</span><span class="mb-sp"></span>
          <button class="mb-btn" onclick="GARDEN.mbCmpClose()">취소</button>
          <button class="mb-go" onclick="GARDEN.mbCmtSend(${i})" aria-label="코멘트 보내기">${MB_IC_GO}</button></div>
      </div>`;
    else composer = `<button type="button" class="mb-cclosed" onclick="GARDEN.mbCmpOpen(${i})"><span class="mb-who${isKakaoName(me) ? "" : " is-lk"}">${esc(me)}</span><span class="mb-cclosed__ph">${mo}월 리뷰에 코멘트 남기기…</span><span class="mb-go is-sm" aria-hidden="true">${MB_IC_GO}</span></button>`;
    return `<h4 class="mb-lbl"><span class="mb-kk">kakao</span><span class="mb-lbl__n">${cm.length}</span></h4>${list}${composer}`;
  }
  function mbIssues(x, i) {
    if (_mbIssEdit === i) {
      return `<h4 class="mb-lbl">운영 리뷰</h4>
        <textarea class="mb-iss__ta" id="mb_iss_${i}" rows="5" placeholder="한 줄에 하나씩 적어 주세요">${esc(mbIssItems(x.issues).join("\n"))}</textarea>
        <div class="mb-iss__acts"><button class="mb-btn" onclick="GARDEN.mbIssCancel()">취소</button><button class="mb-btn is-ink" onclick="GARDEN.mbIssSave(${i})">저장</button></div>`;
    }
    const items = mbIssItems(x.issues);
    return `<h4 class="mb-lbl">운영 리뷰<button class="mb-lbl__ed" onclick="GARDEN.mbIssEdit(${i})">수정</button></h4>
      ${items.length ? `<ol class="mb-iss">${items.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : `<p class="mb-empty">운영 리뷰를 적어 주세요. <button class="mb-link" onclick="GARDEN.mbIssEdit(${i})">쓰기</button></p>`}`;
  }
  const MB_IC_RP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>';
  const MB_IC_DOC = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>';
  const MB_IC_MM = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  const MB_IC_PDF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/></svg>';
  function mbCard(x, i) {
    const p = ymParts(x.month);
    return `<article class="mb-card">
      <div class="mb-rail"><b>${p.mo}</b><small>${p.yr}</small>
        <label class="mb-chip" title="미팅일 바꾸기" onclick="const d=this.querySelector('input');if(d&&d.showPicker){try{d.showPicker()}catch(e){}}"><span>미팅</span><b>${x.meetingDate ? esc(meetShort(x.meetingDate)) : "날짜"}</b>
          <input type="date" value="${esc(x.meetingDate)}" data-i="${i}" onchange="GARDEN.mrField(this,'meetingDate');GARDEN.mbRedrawNav()"/></label></div>
      <div class="mb-body">
        <div class="mb-hd">
          <label class="mb-att"><span>참석</span><input type="text" value="${esc(x.attendees)}" placeholder="참석자 입력" data-i="${i}" onblur="GARDEN.mrField(this,'attendees')"/></label>
          <div class="mb-acts">
            ${x.docUrl ? `<a class="mb-btn" href="${esc(x.docUrl)}" target="_blank" rel="noopener" title="${+p.mo}월 리뷰 자료 열기">${MB_IC_DOC}${+p.mo}월 리뷰 자료</a>` : isAdminUser() ? `<button class="mb-btn is-dash" onclick="GARDEN.mbDoc(${i})" title="이 달 리뷰 자료(드라이브 파일·폴더) 링크 넣기">${MB_IC_DOC}${+p.mo}월 리뷰 자료 연결</button>` : ""}
            ${x.docUrl && isAdminUser() ? `<button class="mb-ic" title="리뷰 자료 링크 바꾸기" onclick="GARDEN.mbDoc(${i})">🔗</button>` : ""}
            <button class="mb-btn" onclick="GARDEN.mmOpen(${i})" title="회의록 스튜디오 열기">${MB_IC_MM}회의록${(x.minutes || []).length ? `<span class="mb-btn__n">${(x.minutes || []).length}</span>` : ""}</button>
            <button class="mb-btn is-ink" onclick="GARDEN.mbReport(${i})">${MB_IC_RP}월간 리포트</button>
            <button class="mb-ic" title="리뷰 정보 수정 (월·미팅일·참석자)" onclick="GARDEN.monthlyEditOpen(${i})">✎</button>
            <button class="mb-ic" title="이 리뷰 삭제" onclick="GARDEN.mrDelete(${i})">✕</button>
          </div>
        </div>
        <div class="mb-cols"><div class="mb-col">${mbIssues(x, i)}</div><div class="mb-col">${mbFeedback(x, i)}</div></div>
      </div>
    </article>`;
  }
  function mbYm(x) { const p = ymParts(x.month); return { y: +p.yr, m: +p.mo }; }
  function mbReportBody(r) {
    const prev = r.issPrev.length, d = r.iss.length - prev;
    const kpi = (l, v, u, s2) => `<div><span>${l}</span><b>${v}<small>${u}</small></b><i>${s2}</i></div>`;
    return `<div class="mb-kpi">
        ${kpi("식물 이슈", r.iss.length, "건", d ? `<em class="${d > 0 ? "is-up" : "is-down"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)}</em> 전월 ${prev}건` : "전월과 같음")}
        ${kpi("완료율", r.iss.length ? r.rate : "—", r.iss.length ? "%" : "", `${r.done.length}건 완료`)}
        ${kpi("카카오 민원", r.vok, "건", "VOK")}
        ${kpi("운영 비용", r.cost ? wonShort(r.cost) : "0", r.cost ? "" : "원", `안전 사고 ${r.inc.length}건 · 회의 ${r.meet.length}회`)}
      </div>
      <div class="rp-sheet-wrap">${rpSheetHTML(r)}</div>
      <div class="mb-sum"><b>${r.m}월 코멘트 <small>자동 산출</small></b><ul>${rpSummaryLines(r).map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>`;
  }
  function mbReviewA4(x) {
    const p = ymParts(x.month), items = mbIssItems(x.issues), cm = x.comments || [];
    return `<section class="mb-a4">
      <p class="mb-a4__eb">AGIT GARDEN / MONTHLY REVIEW</p>
      <h1 class="mb-a4__ttl">${p.yr}년 ${+p.mo}월 월간 리뷰</h1>
      <p class="mb-a4__meta">${x.meetingDate ? `<span>미팅 <b>${esc(x.meetingDate)}</b></span>` : ""}${x.attendees ? `<span>참석 <b>${esc(x.attendees)}</b></span>` : ""}</p>
      <h2 class="mb-a4__h"><i>01</i>운영 리뷰</h2>
      ${items.length ? `<ol class="mb-iss">${items.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : `<p class="mb-empty">기록 없음</p>`}
      <h2 class="mb-a4__h"><i>02</i><span class="mb-kk">kakao</span></h2>
      ${cm.length ? `<div class="mb-fb">${cm.map((c) => `<blockquote class="mb-q"><div class="mb-q__t">${esc(c.text)}</div><footer><span class="mb-who">${esc(c.author) || "카카오"}</span>${c.at ? `<span class="mb-at">${esc(c.at)}</span>` : ""}</footer></blockquote>`).join("")}</div>` : `<p class="mb-empty">코멘트 없음</p>`}
      <p class="mb-a4__foot">AGIT GARDEN · 링키지랩 · 다음 쪽: ${+p.mo}월 운영 리포트</p>
    </section>`;
  }

  /* ===== 회의록 스튜디오 — 녹취 텍스트 → 스마트 정리 ===== */
  function mmTokens(s) {
    return String(s).toLowerCase().replace(/[^가-힣a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  }
  const MM_STOP = new Set("그리고 그래서 하지만 그런데 근데 저희 우리 그거 이거 오늘 이번 대해 대한 관련 경우 정도 하는 해서 있는 있고 같은 같아요 네 예 음 그 좀 이 저 그럼 일단 그냥 진짜 약간".split(" "));
  function mmSummarize(sentences, n) {
    const freq = {};
    sentences.forEach((s) => mmTokens(s).forEach((w) => { if (w.length > 1 && !MM_STOP.has(w)) freq[w] = (freq[w] || 0) + 1; }));
    return sentences.map((s, idx) => { const ws = mmTokens(s); let sc = 0; ws.forEach((w) => (sc += freq[w] || 0)); return { s, idx, score: sc / Math.sqrt(ws.length || 1) }; })
      .sort((a, b) => b.score - a.score).slice(0, n).sort((a, b) => a.idx - b.idx).map((o) => o.s);
  }
  // 녹취 텍스트 → { summary[], decisions[], actions[] }
  function mmStructure(raw) {
    const text = String(raw || "").replace(/\r/g, "").trim();
    if (!text) return { summary: [], decisions: [], actions: [] };
    const lines = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const sentences = text.split(/(?<=[.!?。…])\s+|\n+/).map((s) => s.replace(/^[-•\d.)\s]+/, "").trim()).filter((s) => s.length > 6);
    const D_KW = /(결정|확정|합의|승인|채택|하기로\s*(함|했|결정)|로\s*정(함|했|하기로))/;
    const A_KW = /(하기로|해야|할\s*것|액션|todo|to-?do|담당|까지|예정|팔로업|follow[\s-]?up|공유(하|해|할)|확인(하|해|할)|처리|준비|전달|요청|검토|반영|정리(하|해|할))/i;
    const seen = new Set(), decisions = [], actions = [];
    lines.forEach((l) => {
      const key = l.replace(/\s/g, "").slice(0, 40);
      if (seen.has(key)) return; seen.add(key);
      if (D_KW.test(l)) decisions.push(l);
      else if (A_KW.test(l)) actions.push(l);
    });
    return { summary: mmSummarize(sentences, 3), decisions: decisions.slice(0, 12), actions: actions.slice(0, 20) };
  }
  function mmMarkdown(x, m) {
    const meta = [x.month ? x.month : "", x.meetingDate ? "미팅 " + x.meetingDate : "", x.attendees ? "참석 " + x.attendees : ""].filter(Boolean).join(" · ");
    let md = `# ${m.title || (x.month + " 회의록")}\n`;
    if (meta) md += `> ${meta}\n`;
    md += `_작성 ${m.at || ""} · AGIT GARDEN_\n`;
    if (m.summary && m.summary.length) md += `\n## 📌 핵심 요약\n` + m.summary.map((s) => `- ${s}`).join("\n") + "\n";
    if (m.decisions && m.decisions.length) md += `\n## ✅ 결정사항\n` + m.decisions.map((s) => `- ${s}`).join("\n") + "\n";
    if (m.actions && m.actions.length) md += `\n## 🎯 액션 아이템\n` + m.actions.map((s) => `- [ ] ${s}`).join("\n") + "\n";
    if (m.raw) md += `\n## 🗒 전체 기록\n${m.raw}\n`;
    return md;
  }
  function mmChips(m) {
    const parts = [];
    if (m.summary && m.summary.length) parts.push(`<span class="mm-chip mm-chip--sum">📌 요약 ${m.summary.length}</span>`);
    if (m.decisions && m.decisions.length) parts.push(`<span class="mm-chip mm-chip--dec">✅ 결정 ${m.decisions.length}</span>`);
    if (m.actions && m.actions.length) parts.push(`<span class="mm-chip mm-chip--act">🎯 액션 ${m.actions.length}</span>`);
    return parts.join("");
  }
  function mmSaved(x, m, i) {
    const body = [
      m.summary && m.summary.length ? `<div class="mm-sec"><p class="mm-sec__h">📌 핵심 요약</p><ul>${m.summary.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>` : "",
      m.decisions && m.decisions.length ? `<div class="mm-sec"><p class="mm-sec__h">✅ 결정사항</p><ul>${m.decisions.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>` : "",
      m.actions && m.actions.length ? `<div class="mm-sec mm-sec--act"><p class="mm-sec__h">🎯 액션 아이템</p><ul>${m.actions.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>` : "",
    ].join("");
    return `<article class="mm-card" data-mid="${m.id}">
      <header class="mm-card__top">
        <button class="mm-card__toggle" onclick="GARDEN.mmView('${m.id}')" aria-expanded="false">
          <span class="mm-card__title">${esc(m.title) || (esc(x.month) + " 회의록")}</span>
          <span class="mm-card__chev">▾</span>
        </button>
        <div class="mm-card__chips">${mmChips(m)}</div>
      </header>
      <p class="mm-card__at">${esc(m.at)}</p>
      <div class="mm-card__body" hidden>
        ${body || `<p class="mm-empty">추출된 항목이 없어요. 전체 기록만 저장되었습니다.</p>`}
        ${m.raw ? `<details class="mm-raw"><summary>🗒 전체 녹취 보기</summary><pre>${esc(m.raw)}</pre></details>` : ""}
        <div class="mm-card__act">
          <button class="mm-mini" onclick="GARDEN.mmCopy(${i},'${m.id}')">복사</button>
          <button class="mm-mini" onclick="GARDEN.mmDownload(${i},'${m.id}')">.md 저장</button>
          <button class="mm-mini mm-mini--del" onclick="GARDEN.mmDelete(${i},'${m.id}')">삭제</button>
        </div>
      </div>
    </article>`;
  }
  // 스레드에 붙는 작은 회의록 버튼 (누르면 팝업)
  function minutesBtn(x, i) {
    const n = (x.minutes || []).length;
    return `<button class="mm-btn" onclick="GARDEN.mmOpen(${i})" title="회의록 스튜디오 열기">
      <span class="mm-btn__ic">🎙</span><span class="mm-btn__t">회의록</span>
      <span class="mm-btn__n" data-i="${i}">${n ? n : "＋"}</span>
    </button>`;
  }
  // 회의록 스튜디오 — 팝업(모달)
  function minutesModal(i) {
    const x = getMonthly()[i]; if (!x) return "";
    const list = x.minutes || [];
    const saved = list.length ? list.map((m) => mmSaved(x, m, i)).join("") : `<p class="mm-none">저장된 회의록이 없어요. 녹취 텍스트를 붙여넣고 <b>스마트 정리</b>를 눌러보세요.</p>`;
    const def = `${x.month || ""} 정기미팅 회의록`;
    const p = ymParts(x.month);
    return `<div class="gmodal" id="minutesModal">
      <div class="gmodal__bd" onclick="GARDEN.mmClose()"></div>
      <div class="gmodal__card gmodal__card--wide mm-modal">
        <div class="gmodal__head">
          <h3>🎙 회의록 스튜디오 <span class="mm-modal__sub">${p.yr}.${p.mo}</span></h3>
          <button class="gmodal__x" onclick="GARDEN.mmClose()">×</button>
        </div>
        <div class="mm-studio">
          <input class="mm-studio__title" id="mm_title_${i}" value="${esc(def)}" placeholder="회의록 제목" />
          <textarea class="mm-studio__ta" id="mm_raw_${i}" rows="6"
            placeholder="회의 녹음을 텍스트로 변환해 여기에 붙여넣으세요.&#10;줄바꿈으로 발언을 구분하면 결정·액션 추출이 더 정확해져요."
            oninput="GARDEN.mmPreview(${i})"></textarea>
          <div class="mm-studio__bar">
            <span class="mm-studio__hint" id="mm_hint_${i}">✨ 붙여넣으면 자동으로 요약·결정·액션을 뽑아드려요</span>
            <button class="mm-studio__save" onclick="GARDEN.mmSave(${i})">💾 회의록 저장</button>
          </div>
          <div class="mm-prev" id="mm_prev_${i}" hidden></div>
        </div>
        <div class="mm-list" id="mm_list_${i}">${saved}</div>
      </div>
    </div>`;
  }

  function monthlyModal(i) {
    const isNew = i == null;
    const x = isNew ? { month: "", meetingDate: "", attendees: "" } : getMonthly()[i];
    if (!x) return "";
    return `<div class="gmodal" id="monthlyModal">
      <div class="gmodal__bd" onclick="GARDEN.monthlyClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>${isNew ? "월간 리뷰 열기" : "리뷰 정보 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.monthlyClose()">×</button></div>
        <div class="gform">
          <label class="fld"><span>리뷰 월 *</span><input id="mr_month" type="month" value="${esc(x.month)}"/></label>
          <div class="fld-row">
            <label class="fld"><span>월간 미팅일</span><input id="mr_meet" type="date" value="${esc(x.meetingDate)}"/></label>
            <label class="fld"><span>참석자</span><input id="mr_att" value="${esc(x.attendees)}" placeholder="예: 카렌 · 제이미"/></label>
          </div>
          <p class="fld-note">${isNew ? "열고 나면 이슈·코멘트는 게시판에서 바로 입력·수정할 수 있어요." : "이슈·코멘트는 게시판에서 바로 수정할 수 있어요. 여기서는 월·미팅일·참석자를 수정합니다."}</p>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm" onclick="GARDEN.monthlyClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.monthlySave(${isNew ? "null" : i})">${isNew ? "리뷰 열기" : "저장"}</button>
        </div>
      </div></div>`;
  }

  /* ===== 로딩 스켈레톤 (시트 최초 로드 중) ===== */
  function sproutLoader(text) {
    return `<div class="boot">
      <svg class="sprout" viewBox="0 0 48 60" aria-hidden="true">
        <path class="sprout__stem" d="M24 58 V28"/>
        <path class="sprout__leaf sprout__leaf--l" d="M24 34 C10 34 6 22 9 13 C21 14 27 25 24 34 Z"/>
        <path class="sprout__leaf sprout__leaf--r" d="M24 30 C38 30 42 18 39 9 C27 10 21 21 24 30 Z"/>
      </svg>
      <span class="boot__label">${esc(text || "불러오는 중")}</span>
    </div>`;
  }
  function skRows(n, cols) {
    cols = cols || [38, 18, 14, 12];
    return `<div class="sk-rows">` + Array.from({ length: n }).map(() =>
      `<div class="sk-row">${cols.map((w) => `<span class="sk sk-line" style="width:${w}%"></span>`).join("")}</div>`).join("") + `</div>`;
  }
  function dashSkeleton() {
    return `<section class="view">
      <div class="page-head"><div><p class="eyebrow">Overview</p><h2>운영 대시보드</h2>
        <p class="sub">현황을 불러오고 있어요</p></div></div>
      ${sproutLoader("대시보드 불러오는 중")}
      <div class="dash-bento"><div class="sk sk-card"></div><div class="sk sk-card"></div><div class="sk sk-card bt--s2"></div></div>
    </section>`;
  }
  function crewSkeleton() {
    return `<section class="view">
      <div class="page-head"><div><p class="eyebrow">Crew</p><h2>크루 로스터</h2>
        <p class="sub">명단을 불러오고 있어요</p></div></div>
      ${sproutLoader("크루 명단 불러오는 중")}
      <div class="dash-grid"><div class="sk sk-card"></div><div class="sk sk-card"></div></div>
      <div class="table-wrap">${skRows(6)}</div>
    </section>`;
  }
  function trainingSkeleton() {
    return `<section class="view">
      <div class="page-head"><div><p class="eyebrow">Crew · 교육</p><h2>크루 교육 관리</h2>
        <p class="sub">이수 현황을 불러오고 있어요</p></div></div>
      ${sproutLoader("교육 현황 불러오는 중")}
      <div class="dash-card"><div class="sk sk-card sk-card--flat"></div></div>
      <div class="table-wrap" style="margin-top:14px">${skRows(4, [24, 60])}</div>
    </section>`;
  }

  /* ===== 월간리포트 — 자동 산출 리포트 (식물 이슈 · 운영 비용 · 안전) ===== */
  let _rpY = new Date().getFullYear(), _rpM = new Date().getMonth() + 1;
  function reReport() { app.innerHTML = views.report(); }

  const rpYm = (y, m) => `${y}-${m < 10 ? "0" : ""}${m}`;
  function rpShift(y, m, d) { const t = new Date(y, m - 1 + d, 1); return { y: t.getFullYear(), m: t.getMonth() + 1 }; }
  function rpDays(a, b) {
    const pa = String(a || "").match(/^(\d{4})-(\d{2})-(\d{2})/), pb = String(b || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!pa || !pb) return null;
    const d = (Date.UTC(+pb[1], +pb[2] - 1, +pb[3]) - Date.UTC(+pa[1], +pa[2] - 1, +pa[3])) / 864e5;
    return d >= 0 ? d : null;
  }
  // 배열 → [{ k, n }] 내림차순 (fixed 순서가 있으면 그 순서 유지, 0건 제외)
  function rpCount(list, key, val, fixed) {
    const m = {};
    list.forEach((x) => { const k = x[key] || "기타"; m[k] = (m[k] || 0) + (val ? val(x) : 1); });
    const keys = fixed ? fixed.filter((k) => k in m).concat(Object.keys(m).filter((k) => fixed.indexOf(k) < 0)) : Object.keys(m);
    const out = keys.map((k) => ({ k, n: m[k] }));
    return fixed ? out : out.sort((a, b) => b.n - a.n);
  }
  function rpDelta(cur, prev, fmt) {
    if (!prev && !cur) return `<span class="rp-delta">전월 동일</span>`;
    if (!prev) return `<span class="rp-delta">전월 0</span>`;
    const d = cur - prev;
    if (!d) return `<span class="rp-delta">전월 동일</span>`;
    const pct = Math.round((d / prev) * 100);
    return `<span class="rp-delta ${d > 0 ? "is-up" : "is-down"}">${d > 0 ? "▲" : "▼"} ${fmt ? fmt(Math.abs(d)) : Math.abs(d)} (${pct > 0 ? "+" : ""}${pct}%)</span>`;
  }

  function rpData(y, m) {
    const ym = rpYm(y, m), pv = rpShift(y, m, -1), pym = rpYm(pv.y, pv.m);
    const issAll = getIssues().map((x, i) => ({ x, i }));
    const iss = issAll.filter(({ x }) => String(x.date).slice(0, 7) === ym);
    const issPrev = issAll.filter(({ x }) => String(x.date).slice(0, 7) === pym);
    const done = iss.filter(({ x }) => x.status === "완료");
    const days = done.map(({ x }) => rpDays(x.date, x.doneAt)).filter((d) => d != null);
    const carry = issAll.filter(({ x }) => x.date && x.date < ym + "-01" && x.status !== "완료");
    const stlAll = getSettle().map((x, i) => ({ x, i }));
    const stl = stlAll.filter(({ x }) => String(x.date).slice(0, 7) === ym);
    const stlPrev = stlAll.filter(({ x }) => String(x.date).slice(0, 7) === pym);
    const sum = (arr) => arr.reduce((s, { x }) => s + (Number(x.amount) || 0), 0);
    const cost = sum(stl), costPrev = sum(stlPrev);
    const unpaid = sum(stl.filter(({ x }) => x.status !== "정산완료"));
    // 최근 6개월 월별 지표 (월별 비교표용)
    const incAll = getIncidents(), meetAll = getSafetyMeetings();
    const months = [];
    for (let k = -5; k <= 0; k++) {
      const t = rpShift(y, m, k), tym = rpYm(t.y, t.m);
      const mi = issAll.filter(({ x }) => String(x.date).slice(0, 7) === tym).map(({ x }) => x);
      const ms = stlAll.filter(({ x }) => String(x.date).slice(0, 7) === tym).map(({ x }) => x);
      const md = mi.filter((x) => x.status === "완료");
      const mdays = md.map((x) => rpDays(x.date, x.doneAt)).filter((d) => d != null);
      const amt = (arr) => arr.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      const cat = {}, scat = {};
      mi.forEach((x) => { const c = x.category || "기타"; cat[c] = (cat[c] || 0) + 1; });
      ms.forEach((x) => { const c = x.category || "기타"; scat[c] = (scat[c] || 0) + (Number(x.amount) || 0); });
      months.push({
        label: `${t.m}월`, cur: k === 0,
        iss: mi.length, done: md.length, rate: mi.length ? Math.round((md.length / mi.length) * 100) : null,
        avg: mdays.length ? Math.round((mdays.reduce((a, b) => a + b, 0) / mdays.length) * 10) / 10 : null,
        vok: mi.filter((x) => x.source === "VOK").length, urgent: mi.filter((x) => x.urgency === "긴급").length,
        cat, cost: amt(ms), scat, unpaid: amt(ms.filter((x) => x.status !== "정산완료")),
        inc: incAll.filter((x) => String(x.date).slice(0, 7) === tym).length,
        meet: meetAll.filter((x) => String(x.date).slice(0, 7) === tym).length,
      });
    }
    const inc = incAll.filter((x) => String(x.date).slice(0, 7) === ym);
    const meet = meetAll.filter((x) => String(x.date).slice(0, 7) === ym);
    const xs = iss.map(({ x }) => x);
    return {
      ym, y, m, iss, issPrev, done, carry, stl, cost, costPrev, unpaid, months, inc, meet,
      rate: iss.length ? Math.round((done.length / iss.length) * 100) : 0,
      avgDays: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null,
      urgent: xs.filter((x) => x.urgency === "긴급").length,
      vok: xs.filter((x) => x.source === "VOK").length,
      recur: xs.filter((x) => x.recur).length,
      byCat: rpCount(xs, "category", null, ISS_CATEGORIES),
      byBld: rpCount(xs, "building", null, ISS_BUILDINGS),
      bySt: rpCount(xs, "status", null, ISS_STATUS),
      bySpecies: rpCount(xs.filter((x) => x.species), "species").slice(0, 5),
      costCat: rpCount(stl.map(({ x }) => x), "category", (x) => Number(x.amount) || 0, STL_CATEGORIES),
      costPlace: rpCount(stl.map(({ x }) => x), "place", (x) => Number(x.amount) || 0, STL_PLACES),
      costSt: rpCount(stl.map(({ x }) => x), "status", (x) => Number(x.amount) || 0, STL_STATUS),
    };
  }

  // 자동 요약 문장 (화면 + 복사용 공용)
  function rpSummaryLines(r) {
    const L = [];
    const prevN = r.issPrev.length, dN = r.iss.length - prevN;
    if (r.iss.length) {
      const top = r.byCat.slice().sort((a, b) => b.n - a.n).slice(0, 2).map((c) => `${c.k} ${c.n}건`).join(" · ");
      L.push(`식물 이슈 ${r.iss.length}건 발생 (전월 ${prevN}건 대비 ${dN === 0 ? "동일" : (dN > 0 ? "+" : "") + dN + "건"}) — 주요 분류: ${top}.`);
      L.push(`이 중 ${r.done.length}건 완료(완료율 ${r.rate}%)${r.avgDays != null ? `, 평균 처리 ${r.avgDays}일` : ""}.${r.iss.length - r.done.length ? ` 미완료 ${r.iss.length - r.done.length}건은 계속 관리 중.` : ""}`);
      const flags = [];
      if (r.vok) flags.push(`카카오 민원(VOK) ${r.vok}건`);
      if (r.urgent) flags.push(`긴급 ${r.urgent}건`);
      if (r.recur) flags.push(`반복 이슈 ${r.recur}건`);
      if (flags.length) L.push(flags.join(" · ") + " 포함.");
    } else {
      L.push(`이번 달 등록된 식물 이슈 없음 (전월 ${prevN}건).`);
    }
    if (r.carry.length) L.push(`이전 달부터 이월된 미해결 이슈 ${r.carry.length}건.`);
    if (r.stl.length) {
      const topC = r.costCat.slice().sort((a, b) => b.n - a.n)[0];
      const dC = r.cost - r.costPrev;
      L.push(`운영 비용 총 ${won(r.cost)} · ${r.stl.length}건 (전월 ${won(r.costPrev)} 대비 ${dC === 0 ? "동일" : (dC > 0 ? "+" : "-") + won(Math.abs(dC))})${topC && topC.n > 0 ? ` — 최대 항목 ${topC.k} ${won(topC.n)}(${Math.round((topC.n / (r.cost || 1)) * 100)}%)` : ""}.`);
      L.push(r.unpaid ? `미정산(예정·청구) ${won(r.unpaid)} 남아 있음.` : `이번 달 비용은 모두 정산 완료.`);
    } else {
      L.push(`이번 달 등록된 정산(비용) 내역 없음.`);
    }
    if (r.inc.length || r.meet.length) L.push(`안전: 사고·아차 ${r.inc.length}건 · 안전 회의 ${r.meet.length}회.`);
    return L;
  }

  // 월별 비교표 — 지표는 줄, 최근 6개월은 칸 (이번 달 강조 · 마지막 칸 전월 대비)
  // goodUp: 늘면 좋은 지표(완료율·안전 회의), 그 외는 늘면 빨강
  function rpSheetRows(r) {
    const M = r.months, cur = M.length - 1;
    const rows = [];
    const grp = (l) => rows.push({ grp: l });
    const row = (l, key, fmt, opt) => rows.push({ l, vals: M.map((t) => (typeof key === "function" ? key(t) : t[key])), fmt, ...(opt || {}) });
    const n = (v) => (v == null ? "—" : v + "건");
    const keysOf = (fixed, prop) => fixed.concat(Object.keys(M.reduce((o, t) => Object.assign(o, t[prop]), {})).filter((c) => fixed.indexOf(c) < 0))
      .filter((c) => M.some((t) => t[prop][c]));
    grp("식물 이슈");
    row("발생", "iss", n, { strong: true });
    row("완료", "done", n, { goodUp: true });
    row("완료율", "rate", (v) => (v == null ? "—" : v + "%"), { goodUp: true });
    row("평균 처리", "avg", (v) => (v == null ? "—" : v + "일"));
    row("카카오 민원", "vok", n, { sub: "VOK" });
    row("긴급", "urgent", n);
    keysOf(ISS_CATEGORIES, "cat").forEach((c) => row(c, (t) => t.cat[c] || 0, n, { minor: true }));
    grp("운영 비용");
    row("총 비용", "cost", wonShort, { strong: true });
    keysOf(STL_CATEGORIES, "scat").forEach((c) => row(c, (t) => t.scat[c] || 0, wonShort, { minor: true }));
    row("미정산", "unpaid", wonShort, { sub: "예정·청구" });
    grp("안전 · 보건");
    row("사고 · 아차", "inc", n);
    row("안전 회의", "meet", (v) => v + "회", { goodUp: true });
    return { rows, M, cur };
  }
  function rpSheetHTML(r, compact) {
    const { rows, M, cur } = rpSheetRows(r);
    const cols = M.length + 2;
    const diff = (x) => {
      const a = x.vals[cur], b = x.vals[cur - 1];
      if (a == null || b == null || a === b) return `<span class="rp-dl">—</span>`;
      const d = Math.round((a - b) * 10) / 10, up = d > 0, good = x.goodUp ? up : !up;
      return `<span class="rp-dl ${good ? "is-good" : "is-bad"}">${up ? "▲" : "▼"} ${x.fmt(Math.abs(d))}</span>`;
    };
    return `<table class="rp-sheet ${compact ? "rp-sheet--a4" : ""}">
      <thead><tr><th>지표</th>${M.map((t) => `<th class="num ${t.cur ? "is-cur" : ""}">${t.label}</th>`).join("")}<th class="num">전월 대비</th></tr></thead>
      <tbody>${rows.map((x) => x.grp
        ? `<tr class="rp-sheet__grp"><td colspan="${cols}">${x.grp}</td></tr>`
        : `<tr class="${x.minor ? "is-minor" : ""} ${x.strong ? "is-strong" : ""}"><td>${esc(x.l)}${x.sub ? `<small>${x.sub}</small>` : ""}</td>${x.vals.map((v, i) => `<td class="num ${i === cur ? "is-cur" : ""} ${!v ? "is-zero" : ""}">${x.fmt(v)}</td>`).join("")}<td class="num">${diff(x)}</td></tr>`).join("")}</tbody>
    </table>`;
  }
  const wonShort = (n) => n >= 1e8 ? (Math.round(n / 1e7) / 10) + "억" : n >= 1e4 ? Math.round(n / 1e4).toLocaleString("en-US") + "만" : (n || 0).toLocaleString("en-US");

  function monthlyReportHTML() {
    const r = rpData(_rpY, _rpM);
    const sumLines = rpSummaryLines(r).map((l) => `<li>${esc(l)}</li>`).join("");
    const issRows = r.iss.slice().sort((a, b) => (a.x.date < b.x.date ? -1 : 1)).map(({ x, i }) => {
      const d = rpDays(x.date, x.doneAt);
      return `<tr class="${x.status === "완료" ? "is-done" : ""}" onclick="GARDEN.issueOpen(${i})">
        <td class="mono">${esc(x.date).slice(5)}</td>
        <td>${esc(x.building)}${x.location ? ` · ${esc(x.location)}` : ""}</td>
        <td>${esc(x.category)}</td>
        <td class="iss-td-title">${esc(x.detail) || "—"}${x.recur ? ` <span class="iss-recur-sm">반복</span>` : ""}</td>
        <td>${issSrc(x.source)}</td>
        <td><span class="iss-row__urg" data-u="${esc(x.urgency)}">${esc(x.urgency)}</span></td>
        <td><span class="iss-tag ${x.status === "완료" ? "iss-tag--done" : ""}">${esc(x.status)}</span></td>
        <td class="num">${d != null ? d + "일" : "—"}</td>
      </tr>`;
    }).join("");
    const carryRows = r.carry.slice().sort((a, b) => (a.x.date < b.x.date ? -1 : 1)).map(({ x, i }) =>
      `<div class="dri-row" onclick="GARDEN.issueOpen(${i})">
        <span class="dri-date">${esc(x.date).slice(2).replace(/-/g, ".")}</span>
        <span class="dri-loc"><span class="iss-chip-b">${esc(x.building)}</span>${x.location ? `<span class="dri-place">${esc(x.location)}</span>` : ""}</span>
        <span class="dri-title">${esc(x.detail) || "제목 없음"}</span>
        <span class="iss-row__urg" data-u="${esc(x.urgency)}">${esc(x.urgency)}</span>
        <span class="iss-tag">${esc(x.status)}</span>
      </div>`).join("");
    const stlRows = r.stl.slice().sort((a, b) => (a.x.date < b.x.date ? -1 : 1)).map(({ x, i }) =>
      `<tr onclick="GARDEN.settleOpen(${i})">
        <td class="mono">${esc(x.date).slice(5)}</td>
        <td>${esc(x.place) || "—"}</td>
        <td>${esc(x.category)}</td>
        <td class="stl-title">${esc(x.title) || "—"}</td>
        <td>${esc(x.vendor) || "—"}</td>
        <td class="stl-amt">${won(x.amount)}</td>
        <td><span class="iss-tag ${x.status === "정산완료" ? "iss-tag--done" : ""}">${esc(x.status)}</span></td>
      </tr>`).join("");
    const safety = r.inc.map((x) => `<p><span class="mono">${esc(x.date).slice(5)}</span> <b>${esc(x.type)}</b> ${esc(x.place)} — ${esc(x.content) || "내용 없음"} <span class="iss-tag ${x.status === "완료" ? "iss-tag--done" : ""}">${esc(x.status)}</span></p>`)
      .concat(r.meet.map((x) => `<p><span class="mono">${esc(x.date).slice(5)}</span> <b>${esc(x.title) || "회의"}</b> ${x.org ? esc(x.org) : ""}</p>`)).join("");

    return `
      <div class="rp-head">
        <div>
          <p class="mr-eyebrow">AGIT GARDEN<span>·</span>MONTHLY REPORT</p>
          <h2 class="rp-title">${r.y}년 ${r.m}월 운영 리포트</h2>
        </div>
        <div class="rp-head__r">
          <div class="rp-mnav">
            <button class="iss-nav" onclick="GARDEN.rpStep(-1)" title="이전 달">←</button>
            <button class="rp-thismonth" onclick="GARDEN.rpStep(0)" title="이번 달로">이번 달</button>
            <button class="iss-nav" onclick="GARDEN.rpStep(1)" title="다음 달">→</button>
          </div>
          <button class="btn btn--sm" onclick="GARDEN.rpCopy()">요약 복사</button>
          <button class="btn btn--sm rp-print" onclick="GARDEN.rpPrint()">A4 인쇄 · PDF</button>
        </div>
      </div>

      <div class="dash-card rp-sheet-card">
        <div class="card-head"><h3>월별 비교</h3><span class="asof">최근 6개월 · 이번 달 강조 · ▲▼ 전월 대비</span></div>
        <div class="rp-sheet-wrap">${rpSheetHTML(r)}</div>
        <div class="rp-cmt"><p class="rp-cmt__l">${r.m}월 코멘트<small>자동 산출</small></p><ul class="rp-sumlist">${sumLines}</ul></div>
      </div>

      <div class="dash-card rp-block">
        <div class="card-head"><h3>${r.m}월 이슈 내역</h3><span class="chip-mono">${r.iss.length}</span><span class="asof">행을 누르면 상세가 열립니다</span></div>
        ${r.iss.length ? `<div class="table-wrap"><table class="grid-table iss-table rp-table">
          <thead><tr><th>발생일</th><th>구역</th><th>분류</th><th>이슈</th><th>구분</th><th>긴급도</th><th>상태</th><th class="num">처리</th></tr></thead>
          <tbody>${issRows}</tbody></table></div>` : `<p class="rp-none">이번 달 등록된 이슈가 없습니다.</p>`}
      </div>
      ${r.carry.length ? `<div class="dash-card rp-block">
        <div class="card-head"><h3>이월 미해결 이슈</h3><span class="chip-mono">${r.carry.length}</span><span class="asof">${r.m}월 이전 발생 · 현재 미완료</span></div>
        <div class="dri-list">${carryRows}</div></div>` : ""}

      <div class="dash-card rp-block">
        <div class="card-head"><h3>${r.m}월 정산 내역</h3><span class="chip-mono">${won(r.cost)}</span>${r.unpaid ? `<span class="asof">미정산 ${won(r.unpaid)}</span>` : ""}</div>
        ${r.stl.length ? `<div class="table-wrap"><table class="grid-table stl-table rp-table">
          <thead><tr><th>작업일</th><th>장소</th><th>구분</th><th>작업 내용</th><th>거래처</th><th class="num">비용</th><th>상태</th></tr></thead>
          <tbody>${stlRows}</tbody>
          <tfoot><tr><td colspan="5">합계</td><td class="stl-amt">${won(r.cost)}</td><td></td></tr></tfoot></table></div>` : `<p class="rp-none">이번 달 등록된 정산 내역이 없습니다.</p>`}
      </div>

      <div class="dash-card rp-block">
        <div class="card-head"><h3>안전 · 보건</h3><span class="chip-mono">${r.inc.length + r.meet.length}</span></div>
        ${safety ? `<div class="rp-lines">${safety}</div>` : `<p class="rp-none">이번 달 사고 · 회의 기록 없음</p>`}
      </div>
      ${rpA4HTML(r)}`;
  }

  // A4 요약 한 장 — 화면에서는 숨기고 인쇄할 때만 나온다. 넘치면 rpA4Fit 이 표 아랫줄부터 접는다.
  function rpA4HTML(r) {
    const first = (a, b) => (a ? 0 : 1) - (b ? 0 : 1);
    const iss = r.iss.map(({ x }) => x).sort((a, b) =>
      first(a.status !== "완료", b.status !== "완료") || first(a.source === "VOK", b.source === "VOK") || first(a.urgency === "긴급", b.urgency === "긴급") || (a.date < b.date ? -1 : 1));
    const stl = r.stl.map(({ x }) => x).sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
    const t = new Date(), td = `${t.getFullYear()}.${String(t.getMonth() + 1).padStart(2, "0")}.${String(t.getDate()).padStart(2, "0")}`;
    return `<div class="rp-a4" id="rpA4" aria-hidden="true">
      <div class="rp-a4__head">
        <div><p class="rp-a4__eb">AGIT GARDEN / MONTHLY REPORT</p><p class="rp-a4__ttl">${r.y}년 ${r.m}월 운영 리포트</p></div>
        <p class="rp-a4__meta">링키지랩 스낵&amp;가든 · 조경<br>출력 ${td} · 자동 산출</p>
      </div>
      <div><p class="rp-a4__h">월별 비교 <small>최근 6개월 · 이번 달 강조</small></p>${rpSheetHTML(r, true)}</div>
      <div class="rp-a4__cmt"><p class="rp-a4__h">${r.m}월 코멘트</p><ul>${rpSummaryLines(r).map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>
      <div data-fold="iss"><p class="rp-a4__h">${r.m}월 이슈 내역 <small>${r.iss.length}건 · 미완료 · VOK · 긴급 먼저</small></p>
        ${iss.length ? `<table class="rp-a4__t"><thead><tr><th>발생</th><th>구역</th><th>분류</th><th>이슈</th><th>구분</th><th>상태</th><th class="num">처리</th></tr></thead><tbody>${iss.map((x) => {
          const d = rpDays(x.date, x.doneAt);
          return `<tr class="${x.status === "완료" ? "is-done" : ""}"><td>${esc(x.date).slice(5)}</td><td>${esc(x.building)}${x.location ? " " + esc(x.location) : ""}</td><td>${esc(x.category)}</td><td class="w">${esc(x.detail) || "—"}</td><td>${x.source === "VOK" ? `<b class="rp-a4__vok">VOK</b>` : esc(x.source || "LKG")}</td><td>${esc(x.status)}</td><td class="num">${d != null ? d + "일" : "—"}</td></tr>`;
        }).join("")}</tbody></table><p class="rp-a4__more"></p>` : `<p class="rp-a4__none">등록된 이슈 없음</p>`}</div>
      <div data-fold="stl"><p class="rp-a4__h">${r.m}월 정산 내역 <small>${won(r.cost)}${r.unpaid ? ` · 미정산 ${won(r.unpaid)}` : ""} · 금액 큰 순</small></p>
        ${stl.length ? `<table class="rp-a4__t"><thead><tr><th>작업일</th><th>장소</th><th>구분</th><th>작업 내용</th><th class="num">비용</th><th>상태</th></tr></thead><tbody>${stl.map((x) =>
          `<tr><td>${esc(x.date).slice(5)}</td><td>${esc(x.place) || "—"}</td><td>${esc(x.category)}</td><td class="w">${esc(x.title) || "—"}</td><td class="num"><b>${won(x.amount)}</b></td><td>${esc(x.status)}</td></tr>`).join("")}</tbody>
          <tfoot><tr><td colspan="4">합계 ${r.stl.length}건</td><td class="num">${won(r.cost)}</td><td></td></tr></tfoot></table><p class="rp-a4__more"></p>` : `<p class="rp-a4__none">등록된 정산 없음</p>`}</div>
      <div class="rp-a4__foot"><span>식물 이슈 · 운영 정산 · 산업안전 기록 기준 자동 집계</span><span>AGIT GARDEN · 링키지랩</span></div>
    </div>`;
  }
  // 한 장(1123px)을 넘으면 더 긴 표의 마지막 줄부터 숨기고 '외 n건'을 단다 (Ctrl+P 로 인쇄해도 맞춘다)
  window.addEventListener("beforeprint", () => rpA4Fit());
  function rpA4Fit() {
    const page = document.getElementById("rpA4"); if (!page) return;
    page.classList.add("is-measure");
    const fold = (k) => page.querySelector(`[data-fold="${k}"]`);
    const shown = (k) => (fold(k) ? [...fold(k).querySelectorAll("tbody tr")].filter((tr) => !tr.hidden) : []);
    page.querySelectorAll("tbody tr").forEach((tr) => (tr.hidden = false));
    page.querySelectorAll(".rp-a4__more").forEach((p) => (p.textContent = ""));
    let guard = 300;
    while (page.scrollHeight > page.clientHeight + 1 && guard--) {
      const a = shown("iss"), b = shown("stl"), pick = a.length >= b.length ? a : b;
      if (pick.length <= 2) break;
      pick[pick.length - 1].hidden = true;
      ["iss", "stl"].forEach((k) => {
        const f = fold(k), more = f && f.querySelector(".rp-a4__more"); if (!more) return;
        const hid = f.querySelectorAll("tbody tr[hidden]").length;
        more.textContent = hid ? `외 ${hid}건 — 전체는 화면의 ${k === "iss" ? "이슈" : "정산"} 내역에서 확인` : "";
      });
    }
    page.classList.remove("is-measure");
  }

  // 복사용 텍스트 리포트 (메일·메신저 붙여넣기용)
  function rpPlainText() {
    const r = rpData(_rpY, _rpM);
    const out = [`[AGIT GARDEN] ${r.y}년 ${r.m}월 운영 리포트`, ""];
    out.push("■ 요약");
    rpSummaryLines(r).forEach((l) => out.push("- " + l));
    out.push("", `■ 식물 이슈 (${r.iss.length}건)`);
    if (r.byCat.length) out.push("분류: " + r.byCat.map((c) => `${c.k} ${c.n}`).join(", "));
    r.iss.slice().sort((a, b) => (a.x.date < b.x.date ? -1 : 1)).forEach(({ x }) =>
      out.push(`- ${x.date.slice(5)} [${x.building}${x.location ? " " + x.location : ""}] ${x.detail || x.category} · ${x.urgency} · ${x.status}${x.source === "VOK" ? " · VOK" : ""}`));
    if (r.carry.length) out.push(`이월 미해결 ${r.carry.length}건: ` + r.carry.map(({ x }) => x.detail || x.category).join(", "));
    out.push("", `■ 운영 비용 (총 ${won(r.cost)})`);
    if (r.costCat.length) out.push("구분: " + r.costCat.map((c) => `${c.k} ${won(c.n)}`).join(", "));
    r.stl.slice().sort((a, b) => (a.x.date < b.x.date ? -1 : 1)).forEach(({ x }) =>
      out.push(`- ${x.date.slice(5)} [${x.place}] ${x.title} · ${x.category} · ${won(x.amount)} · ${x.status}`));
    if (r.stl.length) out.push(`미정산 잔액: ${won(r.unpaid)}`);
    return out.join("\n");
  }

  /* ===== 교체 현황 — 게임즈 가든 '교체 현황'과 같은 구성 (월별 카드 + 우측 상세 패널 · 단계형 교체 기록) ===== */
  const SW_KEY = "garden-plant-swaps";
  const SW_PLANT_KEY = "garden-swap-plants"; // 기록하기에서 새로 추가한 식물 [[이름, 사진]] (이 기기)
  const SW_ZONE_KEY = "garden-swap-zones";   // 기록하기에서 새로 추가한 자리 {구역: [자리]} (이 기기)
  const SW_MAX = 5; // 교체 전·후 각 최대 사진 수
  const SW_EXTRA_AREA = "직접 추가한 자리"; // 구역을 모르는 기록 위치(다른 기기에서 추가한 자리 등)
  // 가드너는 쉬운 말로 고르고, 화면에는 정리된 사유로 보인다 — [키, 사유(저장·표시), 판단 기준, 아이콘]
  const SW_WHY = [
    ["dead", "고사", "회복 불가 · 줄기 마름", "M12 3c3 4 5 7 5 10a5 5 0 0 1-10 0c0-3 2-6 5-10zM9 14l6-2"],
    ["vigor", "수세 약화", "생장 둔화 · 신초 없음", "M4 20h16M7 20V10M12 20V6M17 20v-7"],
    ["defol", "낙엽 과다", "잎떨굼 · 수관 성김", "M7 4c4 0 7 3 7 7-4 0-7-3-7-7zM14 14c3 0 5 2 5 5-3 0-5-2-5-5zM6 20l2-2"],
    ["chlor", "황화 · 엽소", "잎 변색 · 잎끝 마름", "M5 19c0-8 5-14 14-14 0 9-6 14-14 14zM5 19 13 11"],
    ["root", "과습 · 근부", "뿌리 썩음 · 토양 과습", "M12 3v8M12 11c-3 2-5 5-5 9M12 11c3 2 5 5 5 9M12 11v9"],
    ["pest", "병충해", "깍지벌레 · 응애 · 반점병", "M8 9h8v7a4 4 0 0 1-8 0zM12 9V6M9 4l2 2M15 4l-2 2M4 12h4M16 12h4M4 17h4M16 17h4"],
    ["light", "광량 부족", "저조도 · 도장(웃자람)", "M12 3a7 7 0 1 0 9 9 6 6 0 0 1-9-9z"],
    ["form", "관상가치 저하", "수형 불량 · 미관 훼손", "M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"],
    ["etc", "기타", "사유를 직접 써요", ""],
  ];
  const SW_WHY_L = SW_WHY.map((w) => w[1]);
  // 기록하기에서 고른 사유 → 저장할 글 ('기타'는 직접 쓴 글이 있으면 그 글)
  const swWhyText = (C) => (C.why === "etc" && (C.whyText || "").trim()) || (SW_WHY.find((w) => w[0] === C.why) || [])[1] || "";
  const SW_PLANT_IDEAS = ["고무나무", "여인초", "스투키", "스킨답서스", "극락조", "올리브나무", "아글라오네마", "행운목", "필로덴드론", "드라세나", "몬스테라", "홍콩야자"];
  let _swaps = null, _swMonth = "all", _swDraft = null, _swSel = null, _swMode = "pair", _swF = null;

  function swUid() { return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  const swList = (v) => (Array.isArray(v) ? v : String(v || "").split(/\s*\n\s*|\s*,\s*(?=https?:)/)).map((s) => String(s).trim()).filter(Boolean);
  function normalizeSwaps(arr) {
    return (arr || []).map((x) => ({
      id: x.id || swUid(), status: x.status === "예정" ? "예정" : "완료",
      date: x.date || "", planDate: x.planDate || "", beforeDate: x.beforeDate || "", location: x.location || "",
      species: x.species || "", kind: x.kind === "swap" ? "swap" : "same", to: x.to || "",
      why: x.why || "", note: x.note || "", by: x.by || "",
      before: swList(x.before).slice(0, SW_MAX), after: swList(x.after).slice(0, SW_MAX),
    }));
  }
  function getSwaps() {
    if (_swaps) return _swaps;
    try { const s = localStorage.getItem(SW_KEY); if (s) _swaps = normalizeSwaps(JSON.parse(s)); } catch (e) {}
    if (!_swaps) _swaps = normalizeSwaps(D.plantSwaps || []);
    return _swaps;
  }
  let _pushSW = null;
  function saveSwaps() {
    try { localStorage.setItem(SW_KEY, JSON.stringify(_swaps)); } catch (e) {}
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    clearTimeout(_pushSW);
    _pushSW = setTimeout(() => {
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "plantSwaps", data: _swaps.map((x) => ({ ...x, before: x.before.join("\n"), after: x.after.join("\n") })) }) })
        .catch((e) => console.warn("[GARDEN] 교체 현황 저장 실패:", e));
    }, 700);
  }
  function reSwaps() {
    if (currentView() !== "swaps") return;
    app.innerHTML = views.swaps();
    swAfter();
  }
  const swNarrow = () => window.matchMedia("(max-width: 1440px)").matches;
  function swAfter() { requestAnimationFrame(swMovePill); }
  function swMovePill() {
    const el = document.getElementById("ggSeg"); if (!el) return;
    const b = el.querySelector('button[aria-pressed="true"]'), p = el.querySelector(".gg-pill");
    if (!b || !p || !b.offsetWidth) return;
    p.style.width = b.offsetWidth + "px"; p.style.transform = `translateX(${b.offsetLeft}px)`;
  }
  window.addEventListener("resize", swMovePill);

  // 드라이브 공유 링크 → 이미지로 바로 뜨는 썸네일 주소 (Supabase 주소는 그대로)
  function swImg(u) {
    const s = String(u || "");
    const m = s.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{20,})/);
    return m ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w1200` : s;
  }
  const swUnk = (s) => !s || s === "모르겠어요";
  const swTitle = (x) => x.kind === "swap" ? `${swUnk(x.species) ? "미확인" : x.species} → ${x.to || "미정"}` : (swUnk(x.species) ? (x.to || "식물 미확인") : x.species);
  const swDay = (d) => { const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[2]}월 ${+m[3]}일` : ""; };
  const swMonthOf = (x) => String(x.date || x.planDate || "").slice(0, 7);
  const swMonthLong = (m) => m ? `${m.slice(0, 4)}년 ${+m.slice(5)}월` : "날짜 미정";
  const swMShort = (m) => m ? `${m.slice(2, 4)}년 ${+m.slice(5)}월` : "";
  function swStage(x) {
    const d = x.status === "완료" ? rpDays(x.date, issueTodayStr()) : null;
    if (d == null) return "";
    return d < 28 ? "활착 중" : d < 56 ? "안정화" : "정상 관리";
  }
  function swAreaOf(loc) {
    const g = activeZones().find((a) => a.zones.indexOf(loc) >= 0);
    if (g) return g.area;
    const add = swZoneAdds();
    return Object.keys(add).find((a) => add[a].indexOf(loc) >= 0) || "";
  }
  const swStore = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } };
  const swStoreSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const swZoneAdds = () => swStore(SW_ZONE_KEY, {});
  // 기록하기 화면의 구역 → 자리 (식물 상태 점검 구역 + 이 기기에서 추가한 자리)
  function swAreas() {
    const map = new Map();
    activeZones().forEach((g) => map.set(g.area, g.zones.slice()));
    const add = swZoneAdds();
    Object.keys(add).forEach((a) => { if (!map.has(a)) map.set(a, []); add[a].forEach((z) => { if (map.get(a).indexOf(z) < 0) map.get(a).push(z); }); });
    // 다른 기기에서 직접 추가한 자리도 기록에 남은 위치로 보여 준다
    const known = new Set([...map.values()].flat());
    const extra = [...new Set(getSwaps().map((x) => x.location).filter((z) => z && !known.has(z)))];
    if (extra.length) map.set(SW_EXTRA_AREA, (map.get(SW_EXTRA_AREA) || []).concat(extra));
    return map;
  }
  // 고를 수 있는 식물: 교체 기록(교체 후 사진 우선) · 식물 이슈 · 이 기기에서 추가한 식물
  function swPlants() {
    const m = new Map();
    getSwaps().forEach((x) => { if (x.to && !swUnk(x.to) && !m.get(x.to)) m.set(x.to, x.after[0] ? swImg(x.after[0]) : null); });
    getSwaps().forEach((x) => { if (x.species && !swUnk(x.species) && !m.get(x.species)) m.set(x.species, x.before[0] ? swImg(x.before[0]) : (m.get(x.species) || null)); });
    getIssues().forEach((x) => { if (x.species && !m.has(x.species)) m.set(x.species, null); });
    swStore(SW_PLANT_KEY, []).forEach(([n, src]) => { if (n && !m.get(n)) m.set(n, src || null); });
    return m;
  }

  const SW_LEAF = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14z"/><path d="M5 19 13 11"/></svg>`;
  const SW_SEAM = `<span class="gg-seam"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>`;
  const swEsc = (u) => esc(swImg(u));
  function swHalfOne(src, side, label) {
    return `<div class="gg-half ${side}">${src ? `<img src="${swEsc(src)}" alt="${label}" loading="lazy" referrerpolicy="no-referrer"/>` : `<div class="gg-empty">${SW_LEAF}<span>사진 준비 중</span></div>`}<span class="gg-lab">${label}</span></div>`;
  }
  // 1장 통째 · 2장 위아래 · 3장 큰1+작은2 · 4장 2×2 · 5장 큰1+작은3(마지막 칸에 +1)
  function swCollage(list, side, label) {
    const n = list.length;
    if (n <= 1) return swHalfOne(list[0], side, label);
    const show = list.slice(0, n >= 5 ? 4 : n);
    return `<div class="gg-half ${side} gg-cg gg-cg${Math.min(n, 5)}">${show.map((s, j) =>
      `<i><img src="${swEsc(s)}" alt="${label} ${j + 1}" loading="lazy" referrerpolicy="no-referrer"/>${n >= 5 && j === 3 ? `<b class="gg-more">+${n - 4}</b>` : ""}</i>`).join("")}<span class="gg-lab">${label} ${n}</span></div>`;
  }
  const swPair = (x) => swCollage(x.before, "before", "교체 전") + swCollage(x.after, "after", `교체 후${x.kind === "swap" && x.to ? " · " + esc(x.to) : ""}`) + SW_SEAM;

  function swCard(x, n) {
    return `<button type="button" class="gg-card" data-id="${esc(x.id)}" aria-selected="${_swSel === x.id}" style="--i:${n}" onclick="GARDEN.swapSelect('${esc(x.id)}')">
      <div class="gg-ph">${swPair(x)}</div>
      <div class="gg-card__b">
        <div class="gg-card__t"><b>${esc(swTitle(x))}</b><span class="gg-kind ${x.kind === "swap" ? "gg-kind--swap" : ""}">${x.kind === "swap" ? "수종 변경" : "같은 수종"}</span></div>
        <div class="gg-card__f"><span>${esc(x.location) || "위치 미정"}</span>${x.status === "예정"
          ? `<span class="gg-badge">교체 예정${x.planDate ? " · " + swDay(x.planDate) : ""}</span>`
          : `<span class="gg-when">${swDay(x.date) || "—"}</span>`}</div>
      </div>
    </button>`;
  }

  function swSelected() {
    const all = getSwaps();
    return all.find((x) => x.id === _swSel) || null;
  }
  function swDetailHTML() {
    const x = swSelected();
    if (!x) return `<div class="gg-detail__in gg-detail__none">${SW_LEAF}<p>카드를 누르면<br/>교체 전·후를 크게 볼 수 있어요.</p></div>`;
    const i = getSwaps().indexOf(x);
    const bL = x.before, aL = x.after, hasCmp = bL.length && aL.length;
    const big = (list, side, label) => list.length
      ? `<div class="gg-half ${side}" data-side="${side}"><img src="${swEsc(list[0])}" alt="${label}" referrerpolicy="no-referrer" onclick="GARDEN.swapZoom(this.src)"/><span class="gg-lab">${label}${list.length > 1 ? ` 1/${list.length}` : ""}</span></div>`
      : swHalfOne(null, side, label);
    const strip = (list, side) => list.length > 1 ? `<div class="gg-strip">${list.map((s, j) =>
      `<button type="button" class="${j ? "" : "on"}" onclick="GARDEN.swapShot('${side}',${j},this)" aria-label="${side === "before" ? "교체 전" : "교체 후"} ${j + 1}번째 사진"><img src="${swEsc(s)}" alt="" referrerpolicy="no-referrer"/></button>`).join("")}</div>` : "<div></div>";
    const pair = `<div class="gg-pair gg-bigpair" id="ggBig">${big(bL, "before", "교체 전")}${big(aL, "after", "교체 후")}${SW_SEAM}</div>
      ${bL.length > 1 || aL.length > 1 ? `<div class="gg-strips">${strip(bL, "before")}${strip(aL, "after")}</div>` : ""}`;
    const media = !hasCmp ? pair : `
      <div class="gg-mode" role="group" aria-label="보기 방식">
        <button type="button" aria-pressed="${_swMode === "pair"}" onclick="GARDEN.swapMode('pair')">나란히 보기</button>
        <button type="button" aria-pressed="${_swMode === "slide"}" onclick="GARDEN.swapMode('slide')">밀어서 비교</button></div>
      <div id="ggPairWrap" ${_swMode === "pair" ? "" : "hidden"}>${pair}</div>
      <div id="ggSlideWrap" ${_swMode === "slide" ? "" : "hidden"}>
        <div class="gg-compare" id="ggCmp">
          <img src="${swEsc(aL[0])}" alt="교체 후" referrerpolicy="no-referrer"/><img class="b-img" src="${swEsc(bL[0])}" alt="교체 전" referrerpolicy="no-referrer"/>
          <span class="gg-clab l">교체 전</span><span class="gg-clab r">교체 후</span>
          <input type="range" min="0" max="100" value="50" aria-label="교체 전후 비교" oninput="document.getElementById('ggCmp').style.setProperty('--pos', this.value + '%')"/>
          <span class="gg-handle"><span class="gg-knob"><svg viewBox="0 0 24 24"><path d="M9 6l-6 6 6 6M15 6l6 6-6 6"/></svg></span></span>
        </div></div>`;
    const stage = swStage(x);
    return `<div class="gg-detail__in">
      <div class="gg-dtop"><div><h3>${esc(swTitle(x))}</h3><p>${esc(swMonthLong(swMonthOf(x)))} · ${esc(x.location) || "위치 미정"}</p></div>
        <button class="gg-dclose" type="button" aria-label="닫기" onclick="GARDEN.swapDetailClose()">×</button></div>
      ${media}
      <ol class="gg-steps">
        <li><small>${x.beforeDate ? "교체 전" : "계획 공유"}</small><b>${swDay(x.beforeDate || x.planDate) || "—"}</b></li>
        <li><small>교체 후</small><b>${x.status === "완료" ? swDay(x.date) || "완료" : "예정"}</b></li>
        <li class="now"><small>현재</small><b>${x.status === "완료" ? stage || "관리 중" : "교체 대기"}</b></li>
      </ol>
      <dl class="gg-kv">
        <dt>위치</dt><dd>${esc(x.location) || "—"}</dd>
        <dt>구분</dt><dd>${x.kind === "swap" ? `수종 변경 (${esc(swUnk(x.species) ? "미확인" : x.species)} → ${esc(x.to)})` : "같은 수종으로 교체"}</dd>
        ${x.why ? `<dt>사유</dt><dd>${esc(x.why)}</dd>` : ""}
        ${x.by ? `<dt>기록자</dt><dd>${esc(x.by)}</dd>` : ""}
      </dl>
      ${x.note ? `<div class="gg-note">${esc(x.note)}</div>` : ""}
      <div class="gg-acts">
        ${x.status === "예정" ? `<button type="button" class="gg-approve" onclick="GARDEN.swapEdit(${i}, true)">교체 완료 기록하기</button>` : ""}
        <button type="button" class="gg-edit" onclick="GARDEN.swapEdit(${i})">수정하기</button>
        <button type="button" class="gg-del" onclick="GARDEN.swapDelete(${i})">기록 삭제</button>
      </div>
    </div>`;
  }

  function swSummary(all) {
    const done = all.filter((x) => x.status === "완료").sort((a, b) => (a.date < b.date ? -1 : 1));
    const swapN = done.filter((x) => x.kind === "swap").length;
    const locs = [...new Set(done.map((x) => x.location).filter(Boolean))];
    const areas = [...new Set(locs.map(swAreaOf).filter(Boolean))];
    const first = done[0], last = done[done.length - 1];
    return `<dl class="gg-summary">
      <div><dt>누적 교체</dt><dd>${done.length}<small>건</small></dd><span class="sub">${first ? `${swMShort(swMonthOf(first))} – ${swMShort(swMonthOf(last))}` : "아직 기록 없음"}</span></div>
      <div><dt>수종 변경</dt><dd>${swapN}<small>건</small></dd><span class="sub">같은 수종 ${done.length - swapN}건</span></div>
      <div><dt>교체한 자리</dt><dd>${locs.length}<small>곳</small></dd><span class="sub">${areas.length ? esc(areas.join(" · ")) : "아지트"}</span></div>
      <div><dt>최근 교체</dt><dd>${last ? swDay(last.date) : "—"}</dd><span class="sub">${last ? esc(last.kind === "swap" ? last.to : (swUnk(last.species) ? last.to : last.species)) : ""}</span></div>
    </dl>`;
  }
  function swBoardHTML(all) {
    const months = [...new Set(all.map(swMonthOf).filter(Boolean))].sort();
    if (_swMonth !== "all" && months.indexOf(_swMonth) < 0) _swMonth = "all";
    let lastY = "";
    const seg = `<div class="gg-seg" id="ggSeg" role="group" aria-label="월 선택"><span class="gg-pill"></span>
      <button type="button" aria-pressed="${_swMonth === "all"}" onclick="GARDEN.swapMonth('all')">전체</button>
      ${months.map((m) => {
        const y = m.slice(0, 4), yl = y !== lastY ? `<span class="yr">${y}</span>` : "";
        lastY = y;
        return `${yl}<button type="button" aria-pressed="${_swMonth === m}" onclick="GARDEN.swapMonth('${m}')">${+m.slice(5)}월</button>`;
      }).join("")}</div>`;
    const list = all.filter((x) => _swMonth === "all" || swMonthOf(x) === _swMonth);
    if (!list.length) return seg + `<div class="gg-none">${SW_LEAF}<p>아직 교체 기록이 없어요.</p><span>‘교체 기록하기’로 교체 전·후 사진을 남겨 보세요.</span></div>`;
    const by = {};
    list.forEach((x) => { const m = swMonthOf(x); (by[m] = by[m] || []).push(x); });
    let n = 0;
    return seg + `<div class="gg-months">${Object.keys(by).sort((a, b) => (a < b ? 1 : -1)).map((m) => {
      const arr = by[m].sort((a, b) => ((a.date || a.planDate) < (b.date || b.planDate) ? 1 : -1));
      return `<section class="gg-month"><div class="gg-month__h"><h2>${esc(swMonthLong(m))}</h2><span>${arr.length}건</span></div>
        <div class="gg-grid">${arr.map((x) => swCard(x, n++)).join("")}</div></section>`;
    }).join("")}</div>`;
  }

  /* ── 교체 기록하기: 전체화면 단계형 (한 화면 한 질문 · 큰 버튼 · 사진 중심) ── */
  const SW_STEPS = ["area", "zone", "plant", "same", "why", "before", "after", "check"];
  const SW_IC = {
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>', x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    cam: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>', ok: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
    diff: '<svg viewBox="0 0 24 24"><path d="M4 7h13l-3-3M20 17H7l3 3"/></svg>', plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    album: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
  };
  // 카메라로 찍기 / 앨범에서 고르기 (capture 가 붙은 쪽만 카메라를 바로 연다)
  const swPickBtns = (cls, label, multi = true) => `<div class="gg-pick2">
    <label class="gg-pickbtn">${SW_IC.cam}<span>카메라로 찍기</span><input type="file" accept="image/*" capture="environment" ${multi ? "multiple" : ""} class="${cls}" aria-label="${label} 카메라로 찍기"/></label>
    <label class="gg-pickbtn">${SW_IC.album}<span>앨범에서 고르기</span><input type="file" accept="image/*" ${multi ? "multiple" : ""} class="${cls}" aria-label="${label} 앨범에서 고르기"/></label>
  </div>`;
  // 확인 화면 날짜 줄 — 버튼을 누르면 달력이 바로 열린다(showPicker)
  const swDateRow = (label, id, val, max) => `<li><span>${label}</span><div class="gg-datepick">
    <span class="date-show">${swDateLabel(val)}</span>
    <button type="button" class="date-chg" data-pick="${id}">날짜 바꾸기</button>
    <input type="date" id="${id}" value="${val}" max="${max}" aria-label="${label} 날짜"/></div></li>`;
  const swDateLabel = (s) => { const [y, m, d] = s.split("-").map(Number); return s === issueTodayStr() ? `오늘 ${m}월 ${d}일` : `${y !== new Date().getFullYear() ? y + "년 " : ""}${m}월 ${d}일`; };

  function swFlowOpen() {
    _swF = { step: 0, sub: null, area: null, zone: null, sp: null, same: null, to: null, why: null, whyText: "", bs: [], as: [], date: issueTodayStr(), bdate: issueTodayStr(), done: false, draft: "", newPhoto: null, sent: "" };
    let el = document.getElementById("ggFlow");
    if (!el) { el = document.createElement("div"); el.id = "ggFlow"; el.className = "gg-flow"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "교체 기록하기"); document.body.appendChild(el); }
    el.hidden = false; document.body.style.overflow = "hidden";
    swFlowRender();
  }
  function swFlowClose() { const el = document.getElementById("ggFlow"); if (el) el.hidden = true; document.body.style.overflow = ""; }
  function swFlowGo(d) { _swF.sub = null; _swF.step = Math.max(0, Math.min(SW_STEPS.length - 1, _swF.step + d)); swFlowRender(); }

  function swFlowRender() {
    const C = _swF, el = document.getElementById("ggFlow"), k = SW_STEPS[C.step], areas = swAreas(), plants = swPlants();
    const top = `<div class="gg-ftop">
        <button class="back" type="button" id="f-back" ${(C.step === 0 && !C.sub) || C.done ? "hidden" : ""}>${SW_IC.back}뒤로</button>
        <div class="dots" aria-hidden="true">${C.done ? "" : SW_STEPS.map((_, j) => `<i class="${j === C.step ? "on" : j < C.step ? "done" : ""}"></i>`).join("")}</div>
        <button class="x" type="button" id="f-x" aria-label="닫기">${SW_IC.x}</button></div>`;
    const plantGrid = () => `<div class="gg-bgrid three">${[...plants].map(([n, src]) => `
        <div class="gg-plant">
          <button type="button" class="gg-plantpick" data-p="${esc(n)}">${src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer"/>` : `<span class="noimg">${esc(n[0])}</span>`}<span class="pn">${esc(n)}</span></button>
        </div>`).join("")}
        <button type="button" class="gg-addtile" data-add="plant">${SW_IC.plus}<span>새 식물 추가</span></button>
        <button type="button" class="gg-addtile quiet" data-p="모르겠어요"><b>?</b><span>모르겠어요</span></button>
      </div>`;
    let body = "";
    if (C.done) {
      const miss = !C.bs.length || !C.as.length;
      body = `<div class="gg-donemark">${SW_IC.ok}</div><h2 class="center">기록했어요</h2>
        <p class="hint center" style="margin:0">${C.sent === "fail" ? "사진 일부를 올리지 못했어요. 카드의 ‘수정하기’에서 다시 넣을 수 있어요." : "교체 현황에 바로 올라갔어요."}</p>
        ${miss ? `<p class="hint center" style="margin:0">빠진 사진은 카드의 ‘수정하기’에서 나중에 넣을 수 있어요.</p>` : ""}
        <button class="gg-primary" type="button" id="f-again">하나 더 기록하기</button><button class="gg-ghost" type="button" id="f-close">닫기</button>`;
    } else if (C.sub === "addZone") {
      body = `<h2>새 자리를 만들어요</h2><p class="hint">${esc(C.area)}에 추가할 자리 이름을 써요.</p>
        <input class="gg-bigin" id="f-zone" type="text" maxlength="20" placeholder="예: 일반오피스 8B 창가" value="${esc(C.draft)}" aria-label="자리 이름"/>
        <button class="gg-primary" type="button" id="f-add-zone" ${C.draft.trim() ? "" : "disabled"}>${SW_IC.plus}자리 추가하기</button>`;
    } else if (C.sub === "addArea") {
      body = `<h2>새 구역을 만들어요</h2><p class="hint">구역 이름을 써요. 다음 화면에서 자리를 추가해요.</p>
        <input class="gg-bigin" id="f-area" type="text" maxlength="20" placeholder="예: B동 6층 · 옥외 테라스" value="${esc(C.draft)}" aria-label="구역 이름"/>
        <button class="gg-primary" type="button" id="f-add-area" ${C.draft.trim() ? "" : "disabled"}>${SW_IC.plus}구역 추가하기</button>`;
    } else if (C.sub === "addWhy") {
      body = `<h2>교체 사유를 써요</h2><p class="hint">짧게 써요. 비워 두면 ‘기타’로 기록돼요.</p>
        <input class="gg-bigin" id="f-why" type="text" maxlength="30" placeholder="예: 공간 리뉴얼로 수종 변경" value="${esc(C.whyText || "")}" aria-label="교체 사유"/>
        <button class="gg-primary" type="button" id="f-why-next">다음</button>`;
    } else if (C.sub === "addPlant") {
      body = `<h2>새 식물을 추가해요</h2><p class="hint">이름을 누르거나 직접 써요.</p>
        <div class="gg-keys">${SW_PLANT_IDEAS.filter((n) => !plants.has(n)).map((n) => `<button type="button" class="key ${C.draft === n ? "on" : ""}" data-name="${esc(n)}">${esc(n)}</button>`).join("")}</div>
        <input class="gg-bigin" id="f-name" type="text" maxlength="14" placeholder="식물 이름" value="${esc(C.draft)}" aria-label="식물 이름"/>
        ${C.newPhoto ? `<div class="gg-shot"><img src="${C.newPhoto}" alt="새 식물 사진"/></div>` : ""}
        ${swPickBtns("f-newphoto", "새 식물 사진", false)}
        <button class="gg-primary" type="button" id="f-add-plant" ${C.draft.trim() ? "" : "disabled"}>${SW_IC.plus}${C.newPhoto ? "식물 추가하기" : "사진은 나중에 등록하고 추가"}</button>`;
    } else if (k === "area") {
      body = `<h2>어느 구역이에요?</h2><div class="gg-bgrid">${[...areas.keys()].map((a) => `<button class="gg-bigbtn" type="button" data-a="${esc(a)}">${esc(a)}<small>${areas.get(a).length}곳</small></button>`).join("")}
        <button class="gg-bigbtn add" type="button" data-add="area">${SW_IC.plus}<small>구역 추가</small></button></div>`;
    } else if (k === "zone") {
      body = `<h2>${esc(C.area)} 어디예요?</h2><p class="hint">화분이 있는 자리를 골라요.</p>
        <div class="gg-bgrid three">${(areas.get(C.area) || []).map((z) => `<button class="gg-bigbtn zone" type="button" data-z="${esc(z)}">${esc(z)}</button>`).join("")}
        <button class="gg-bigbtn add" type="button" data-add="zone">${SW_IC.plus}<small>자리 추가</small></button></div>`;
    } else if (k === "plant" || (k === "same" && C.sub === "pickTo")) {
      body = `<h2>${k === "plant" ? "어떤 식물을 바꿨어요?" : "새로 심은 식물을 골라요"}</h2><p class="hint">사진을 보고 골라요. 없으면 새 식물을 추가해요.</p>${plantGrid()}`;
    } else if (k === "same") {
      body = `<h2>같은 식물로 바꿨어요?</h2><div class="gg-bgrid">
        <button class="gg-bigbtn yes" type="button" data-s="1">${SW_IC.ok}네<small>${esc(C.sp)}</small></button>
        <button class="gg-bigbtn" type="button" data-s="0">${SW_IC.diff}아니요<small>다른 식물</small></button></div>`;
    } else if (k === "why") {
      body = `<h2>교체 사유를 골라요</h2><p class="hint">가장 가까운 것 하나를 골라요.</p>
        <div class="gg-bgrid">${SW_WHY.map(([id, t, hint, d]) => `<button class="gg-bigbtn why ${C.why === id ? "yes" : ""}" type="button" data-w="${id}">${d ? `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>` : '<b class="q">…</b>'}<span class="wt">${t}</span><small>${hint}</small></button>`).join("")}</div>`;
    } else if (k === "before" || k === "after") {
      const list = C[k === "before" ? "bs" : "as"], what = k === "before" ? "바꾸기 전" : "바꾼 후";
      body = `<h2>${what} 사진을 넣어요</h2><p class="hint">${list.length ? `${list.length}장 넣었어요 · 최대 ${SW_MAX}장` : `카메라로 찍거나 앨범에서 골라요 · 최대 ${SW_MAX}장`}</p>
        ${list.length ? `<div class="gg-shots">${list.map((u, j) => `<div class="gg-shotth"><img src="${u}" alt="${what} ${j + 1}"/>${j === 0 ? '<span class="cover">대표</span>' : ""}<button type="button" class="rm" data-rm="${j}" aria-label="${j + 1}번째 사진 지우기">×</button></div>`).join("")}
          </div>${list.length < SW_MAX ? `<p class="hint" style="margin:0">사진 더 넣기</p>${swPickBtns("f-file", what)}` : ""}`
          : swPickBtns("f-file", what)}
        <button class="gg-primary" type="button" id="f-next" ${list.length ? "" : "disabled"}>다음</button>
        ${list.length ? "" : '<button class="gg-ghost" type="button" id="f-skip">사진은 나중에 등록할게요</button>'}`;
    } else if (k === "check") {
      const wl = swWhyText(C) || "—";
      body = `<h2>이대로 보낼까요?</h2>
        <div class="gg-recap"><div class="gg-pair">${swCollage(C.bs, "before", "교체 전")}${swCollage(C.as, "after", "교체 후")}${SW_SEAM}</div>
          <ul><li><span>자리</span>${esc(C.zone)}</li><li><span>식물</span>${esc(C.same ? C.sp : `${C.sp} → ${C.to}`)}</li><li><span>사유</span>${esc(wl)}</li>
          ${swDateRow("교체 전", "f-bdate", C.bdate, C.date)}
          ${swDateRow("교체 후", "f-date", C.date, issueTodayStr())}</ul></div>
        <button class="gg-primary" type="button" id="f-send">${SW_IC.ok}보내기</button>`;
    }
    el.innerHTML = top + `<div class="gg-fbody"><div class="gg-fstep" aria-live="polite">${body}</div></div>`;
    const $f = (s) => el.querySelector(s);
    const on = (sel, fn) => el.querySelectorAll(sel).forEach(fn);
    $f("#f-x").onclick = swFlowClose;
    const bk = $f("#f-back");
    if (bk) bk.onclick = () => { if (C.sub === "addPlant" && SW_STEPS[C.step] === "same") { C.sub = "pickTo"; swFlowRender(); } else if (C.sub) { C.sub = null; swFlowRender(); } else swFlowGo(-1); };
    on("[data-a]", (b) => b.onclick = () => { C.area = b.dataset.a; swFlowGo(1); });
    on("[data-z]", (b) => b.onclick = () => { C.zone = b.dataset.z; swFlowGo(1); });
    on("[data-add]", (b) => b.onclick = () => { C.draft = ""; C.newPhoto = null; C.sub = { zone: "addZone", area: "addArea" }[b.dataset.add] || "addPlant"; swFlowRender(); });
    // 구역 추가
    const ai = $f("#f-area"); if (ai) { ai.oninput = () => { C.draft = ai.value; $f("#f-add-area").disabled = !ai.value.trim(); }; ai.focus(); }
    const aa = $f("#f-add-area"); if (aa) aa.onclick = () => {
      const a = C.draft.trim(); if (!a) return;
      const add = swZoneAdds(); if (!add[a] && !areas.has(a)) { add[a] = []; swStoreSet(SW_ZONE_KEY, add); }
      toast(`${a} 구역을 추가했어요`); C.area = a; swFlowGo(1);
    };
    // 기타 사유 직접 쓰기
    const wi = $f("#f-why"); if (wi) { wi.oninput = () => { C.whyText = wi.value; }; wi.focus(); }
    const wn = $f("#f-why-next"); if (wn) wn.onclick = () => swFlowGo(1);
    const pickPlant = (n) => { if (SW_STEPS[C.step] === "plant") { C.sp = n; swFlowGo(1); } else { C.to = n; swFlowGo(1); } };
    on("[data-p]", (b) => b.onclick = () => pickPlant(b.dataset.p));
    on("[data-s]", (b) => b.onclick = () => { C.same = b.dataset.s === "1"; if (C.same) { C.to = C.sp; swFlowGo(1); } else { C.sub = "pickTo"; swFlowRender(); } });
    on("[data-w]", (b) => b.onclick = () => { C.why = b.dataset.w; if (C.why === "etc") { C.sub = "addWhy"; swFlowRender(); } else { C.whyText = ""; swFlowGo(1); } });
    // 자리 추가
    const zi = $f("#f-zone"); if (zi) { zi.oninput = () => { C.draft = zi.value; $f("#f-add-zone").disabled = !zi.value.trim(); }; zi.focus(); }
    const az = $f("#f-add-zone"); if (az) az.onclick = () => {
      const z = C.draft.trim(); if (!z) return;
      const add = swZoneAdds(); add[C.area] = add[C.area] || [];
      if ((areas.get(C.area) || []).indexOf(z) < 0) { add[C.area].push(z); swStoreSet(SW_ZONE_KEY, add); }
      toast(`${z} 자리를 추가했어요`); C.zone = z; swFlowGo(1);
    };
    // 식물 추가
    on("[data-name]", (b) => b.onclick = () => { C.draft = b.dataset.name; swFlowRender(); });
    const nm = $f("#f-name"); if (nm) nm.oninput = () => { C.draft = nm.value; $f("#f-add-plant").disabled = !nm.value.trim(); };
    on(".f-newphoto", (np) => np.onchange = async () => { const file = np.files[0]; if (!file) return; try { C.newPhoto = await swShrink(file); } catch (e) {} swFlowRender(); });
    const ap = $f("#f-add-plant"); if (ap) ap.onclick = async () => {
      const n = C.draft.trim(); if (!n) return;
      let src = C.newPhoto || null;
      if (src) { ap.disabled = true; ap.textContent = "사진 올리는 중…"; try { src = await swUpload(src, `plant_${Date.now()}.jpg`); } catch (e) { src = null; } }
      const list = swStore(SW_PLANT_KEY, []).filter((p) => p[0] !== n); list.push([n, src]); swStoreSet(SW_PLANT_KEY, list);
      toast(src ? `${n} 추가했어요` : `${n} 추가했어요. 사진은 나중에 등록해요`); pickPlant(n);
    };
    // 교체 전·후 사진
    on(".f-file", (f) => f.onchange = async () => {
      const key = k === "before" ? "bs" : "as"; const files = [...f.files].slice(0, SW_MAX - C[key].length);
      if (f.files.length > files.length) toast(`${SW_MAX}장까지만 넣었어요`);
      for (const file of files) { try { C[key].push(await swShrink(file)); } catch (e) { toast("사진을 읽지 못했어요", true); } }
      swFlowRender();
    });
    on("[data-rm]", (b) => b.onclick = () => { C[k === "before" ? "bs" : "as"].splice(+b.dataset.rm, 1); swFlowRender(); });
    const nx = $f("#f-next"); if (nx) nx.onclick = () => swFlowGo(1);
    const sk = $f("#f-skip"); if (sk) sk.onclick = () => swFlowGo(1);
    on("[data-pick]", (b) => b.onclick = () => {
      const inp = $f("#" + b.dataset.pick); if (!inp) return;
      try { inp.showPicker(); } catch (e) { inp.focus(); inp.click(); }
    });
    const cd = $f("#f-date"); if (cd) cd.onchange = () => {
      if (!cd.value || cd.value > issueTodayStr()) { toast("오늘이나 지난 날짜만 고를 수 있어요", true); cd.value = C.date; return; }
      C.date = cd.value; if (C.bdate > C.date) C.bdate = C.date; swFlowRender();
    };
    const bd = $f("#f-bdate"); if (bd) bd.onchange = () => {
      if (!bd.value || bd.value > C.date) { toast("교체 후 날짜와 같거나 이전 날짜만 고를 수 있어요", true); bd.value = C.bdate; return; }
      C.bdate = bd.value; swFlowRender();
    };
    const sd = $f("#f-send"); if (sd) sd.onclick = async () => {
      sd.disabled = true;
      const rec = { id: swUid(), status: "완료", date: C.date, planDate: "", beforeDate: C.bdate, location: C.zone, species: C.sp, kind: C.same ? "same" : "swap", to: C.to,
        why: swWhyText(C), note: "", by: currentUser(), before: [], after: [] };
      let failed = 0;
      for (const [side, key, label] of [["before", "bs", "교체 전"], ["after", "as", "교체 후"]]) {
        for (let j = 0; j < C[key].length; j++) {
          sd.textContent = `사진 올리는 중… ${label} ${j + 1}/${C[key].length}`;
          try { rec[side].push(await swUpload(C[key][j], `${rec.id}_${side === "before" ? "b" : "a"}${j + 1}.jpg`)); }
          catch (e) { console.warn("[GARDEN] 교체 사진 업로드 실패:", e); failed++; }
        }
      }
      sd.textContent = "보내는 중…";
      getSwaps().unshift(rec); saveSwaps();
      C.sent = failed ? "fail" : "ok"; C.done = true; _swSel = rec.id; _swMonth = "all";
      swFlowRender(); reSwaps();
    };
    const ag = $f("#f-again"); if (ag) ag.onclick = swFlowOpen;
    const cl = $f("#f-close"); if (cl) cl.onclick = () => { swFlowClose(); reSwaps(); };
    const hh = el.querySelector(".gg-fstep h2"); if (hh) { hh.setAttribute("tabindex", "-1"); hh.focus({ preventScroll: true }); }
  }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const f = document.getElementById("ggFlow");
    if (f && !f.hidden) swFlowClose();
    else if (document.querySelector(".gg-zoom")) document.querySelector(".gg-zoom").remove();
  });

  /* ── 관리자 수정 폼 (기존 기록 수정 · 교체 예정 → 완료 처리) ── */
  function swPhotoSlots(side) {
    const list = _swDraft[side];
    const items = list.map((s, j) => `<span class="sw-slot"><img src="${esc(swImg(s))}" alt="" referrerpolicy="no-referrer"/>
      ${String(s).startsWith("data:") ? `<em>업로드 대기</em>` : ""}
      <button type="button" title="빼기" onclick="GARDEN.swapPhotoDel('${side}',${j})">×</button></span>`).join("");
    const add = list.length < SW_MAX ? `<label class="sw-slot sw-slot--add">＋ 사진<input type="file" accept="image/*" multiple onchange="GARDEN.swapPhotoAdd('${side}', this)"/></label>` : "";
    return `${items}${add}`;
  }
  function swapFormModal(i, finish) {
    const isNew = i == null;
    const x = isNew
      ? { status: "완료", date: issueTodayStr(), planDate: "", location: "", species: "", kind: "same", to: "", why: "", note: "", by: currentUser(), before: [], after: [] }
      : getSwaps()[i];
    if (!x) return "";
    _swDraft = { before: x.before.slice(), after: x.after.slice() };
    const status = finish ? "완료" : x.status;
    const date = finish && !x.date ? issueTodayStr() : x.date;
    const zones = activeZones().flatMap((g) => g.zones);
    const plants = [...new Set(getSwaps().flatMap((s) => [s.species, s.to]).concat(getIssues().map((s) => s.species)).filter(Boolean))];
    const whys = SW_WHY_L.indexOf(x.why) < 0 && x.why ? [x.why].concat(SW_WHY_L) : SW_WHY_L;
    return `<div class="gmodal" id="swapFormModal">
      <div class="gmodal__bd" onclick="GARDEN.swapClose()"></div>
      <div class="gmodal__card gmodal__card--wide">
        <div class="gmodal__head"><h3>${isNew ? "교체 등록" : finish ? "교체 완료 기록" : "교체 기록 수정"}</h3>
          <button class="gmodal__x" onclick="GARDEN.swapClose()">×</button></div>
        <datalist id="sw_zones">${zones.map((z) => `<option value="${esc(z)}">`).join("")}</datalist>
        <datalist id="sw_plants">${plants.map((p) => `<option value="${esc(p)}">`).join("")}</datalist>
        <div class="gform">
          <div class="fld-row fld-row--3">
            <label class="fld"><span>상태 *</span><select id="sw_status" onchange="GARDEN.swapStatusChange(this.value)">
              <option value="완료" ${status === "완료" ? "selected" : ""}>교체 완료</option>
              <option value="예정" ${status === "예정" ? "selected" : ""}>교체 예정</option></select></label>
            <label class="fld"><span>계획일</span><input id="sw_plan" type="date" value="${esc(x.planDate)}"/></label>
            <label class="fld" id="sw_date_f" ${status === "예정" ? "hidden" : ""}><span>교체 후 날짜 *</span><input id="sw_date" type="date" value="${esc(date)}"/></label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>교체 전 날짜</span><input id="sw_bdate" type="date" value="${esc(x.beforeDate || "")}"/></label>
            <div></div>
          </div>
          <div class="fld-row">
            <label class="fld"><span>위치 *</span><input id="sw_loc" list="sw_zones" value="${esc(x.location)}" placeholder="예: 일반오피스 7A · 창가 B4"/></label>
            <label class="fld"><span>교체 사유</span><input id="sw_why" list="sw_whys" value="${esc(x.why)}" placeholder="고르거나 직접 쓰기"/></label>
            <datalist id="sw_whys">${whys.map((w) => `<option value="${esc(w)}">`).join("")}</datalist>
          </div>
          <div class="sw-kindsel" role="radiogroup" aria-label="구분">
            <label><input type="radio" name="sw_kind" value="same" ${x.kind !== "swap" ? "checked" : ""} onchange="GARDEN.swapKind('same')"/> 같은 수종</label>
            <label><input type="radio" name="sw_kind" value="swap" ${x.kind === "swap" ? "checked" : ""} onchange="GARDEN.swapKind('swap')"/> 수종 변경</label>
          </div>
          <div class="fld-row">
            <label class="fld"><span>교체 전 식물 *</span><input id="sw_sp" list="sw_plants" value="${esc(x.species)}" placeholder="예: 녹보수"/></label>
            <label class="fld" id="sw_to_f" ${x.kind !== "swap" ? "hidden" : ""}><span>교체 후 식물 *</span><input id="sw_to" list="sw_plants" value="${esc(x.to)}" placeholder="예: 홍콩야자"/></label>
          </div>
          <div class="sw-photos">
            <div><span class="sw-photos__h">교체 전 사진 <small>최대 ${SW_MAX}장</small></span><div class="sw-slots" id="sw_ph_before">${swPhotoSlots("before")}</div></div>
            <div><span class="sw-photos__h">교체 후 사진 <small>최대 ${SW_MAX}장</small></span><div class="sw-slots" id="sw_ph_after">${swPhotoSlots("after")}</div></div>
          </div>
          <label class="fld"><span>드라이브 사진 링크로 추가 (선택)</span>
            <div class="sw-linkrow"><input id="sw_link" placeholder="drive.google.com/file/d/… 공유 링크"/>
              <button type="button" class="btn btn--sm" onclick="GARDEN.swapLinkAdd('before')">교체 전에</button>
              <button type="button" class="btn btn--sm" onclick="GARDEN.swapLinkAdd('after')">교체 후에</button></div></label>
          <label class="fld"><span>설명</span><textarea id="sw_note" rows="2" placeholder="예: 저조도 구역이라 내음성 수종으로 교체했어요.">${esc(x.note)}</textarea></label>
          <label class="fld"><span>기록자</span><input id="sw_by" value="${esc(x.by)}" placeholder="예: 데이지"/></label>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm" onclick="GARDEN.swapClose()">취소</button>
          <button class="btn btn--primary btn--sm" id="sw_save" onclick="GARDEN.swapSave(${isNew ? "null" : i})">저장</button>
        </div>
      </div></div>`;
  }

  // 사진 줄이기 (긴 변 1280px · JPEG) → dataURL
  function swShrink(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onerror = rej;
      fr.onload = () => {
        const im = new Image();
        im.onerror = rej;
        im.onload = () => {
          const k = Math.min(1, 1280 / Math.max(im.width, im.height));
          const c = document.createElement("canvas");
          c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
          c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
          res(c.toDataURL("image/jpeg", 0.82));
        };
        im.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  // GAS → Supabase Storage(gd-photos, 게임즈 가든과 같은 방식)에 저장 후 공개 주소 반환 (토큰은 GAS에만)
  async function swUpload(dataUrl, name) {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url) throw new Error("API_URL 없음");
    const r = await fetch(url, { method: "POST", body: JSON.stringify({ type: "uploadSwapPhoto", name, data: dataUrl }) });
    const j = await r.json();
    if (!j || !j.ok || !j.url) throw new Error((j && j.error) || "업로드 실패");
    return j.url;
  }

  /* ---------- VIEWS ---------- */
  /* ===== 체감온도기록 (산업안전보건 · 크루 직접 입력 · 월간 리뷰 PDF) =====
     여름(5~9월): 기상청 여름철 체감온도 — 기온 + 상대습도 (Stull 습구온도 사용)
     겨울(10~4월): 기상청 겨울철 체감온도 — 기온 + 풍속 (기온 10℃ 이하 · 풍속 4.8km/h 이상일 때)
     단계: 여름 31 관심 · 33 주의 · 35 경고 · 38 위험 (고용노동부 폭염 대응 기준)
           겨울 -10 주의 · -25 경고 · -45 위험 (기상청 체감온도 단계) */
  const HT_KEY = "garden-heat-logs";
  const HT_ME_KEY = "garden-heat-me";
  let _heat = null, _heatDeleted = [], _htY = new Date().getFullYear(), _htM = new Date().getMonth() + 1, _htF = null;

  const htSummer = (m) => m >= 5 && m <= 9;
  function htFeel(dateStr, t, rh, wind) {
    const T = Number(t);
    if (!isFinite(T)) return null;
    const m = Number(String(dateStr || "").slice(5, 7)) || (_now.getMonth() + 1);
    if (htSummer(m)) {
      const RH = Number(rh);
      if (!isFinite(RH)) return Math.round(T * 10) / 10;
      const tw = T * Math.atan(0.151977 * Math.sqrt(RH + 8.313659)) + Math.atan(T + RH) - Math.atan(RH - 1.67633)
        + 0.00391838 * Math.pow(RH, 1.5) * Math.atan(0.023101 * RH) - 4.686035;
      const f = -0.2442 + 0.55399 * tw + 0.45535 * T - 0.0022 * tw * tw + 0.00278 * tw * T + 3.0;
      return Math.round(f * 10) / 10;
    }
    const V = (Number(wind) || 0) * 3.6; // m/s → km/h
    if (T <= 10 && V >= 4.8) {
      const f = 13.12 + 0.6215 * T - 11.37 * Math.pow(V, 0.16) + 0.3965 * Math.pow(V, 0.16) * T;
      return Math.round(f * 10) / 10;
    }
    return Math.round(T * 10) / 10;
  }
  // [단계, 크루에게 보여줄 말, css 키]
  function htLevel(feel, dateStr) {
    if (feel == null) return ["—", "", "none"];
    const m = Number(String(dateStr || "").slice(5, 7)) || (_now.getMonth() + 1);
    if (htSummer(m) || feel >= 25) {
      if (feel >= 38) return ["위험", "옥외 작업을 멈춰요. 시원한 곳에서 쉬어요.", "danger"];
      if (feel >= 35) return ["경고", "1시간마다 15분 쉬어요. 오후 2~5시 옥외 작업은 줄여요.", "warn"];
      if (feel >= 33) return ["주의", "2시간마다 20분 이상 쉬어요. 물을 자주 마셔요.", "caution"];
      if (feel >= 31) return ["관심", "물과 그늘을 준비해요. 몸이 이상하면 바로 말해요.", "watch"];
      return ["보통", "평소처럼 일해요. 물은 자주 마셔요.", "ok"];
    }
    if (feel <= -45) return ["위험", "옥외 작업을 멈춰요. 따뜻한 곳에 있어요.", "danger"];
    if (feel <= -25) return ["경고", "옥외 작업을 짧게 해요. 자주 따뜻한 곳에서 쉬어요.", "warn"];
    if (feel <= -10) return ["주의", "장갑·모자를 쓰고 따뜻한 곳에서 자주 쉬어요.", "caution"];
    return ["보통", "평소처럼 일해요. 옷을 따뜻하게 입어요.", "ok"];
  }
  const HT_RANK = { none: 0, ok: 1, watch: 2, caution: 3, warn: 4, danger: 5 };

  function htUid() { return "h" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function normalizeHeat(arr) {
    return (arr || []).map((x) => {
      const r = {
        id: x.id || htUid(), date: String(x.date || "").slice(0, 10), time: String(x.time || "").slice(0, 5),
        place: x.place || "실내", zone: x.zone || "",
        temp: x.temp === "" || x.temp == null ? "" : Number(x.temp),
        hum: x.hum === "" || x.hum == null ? "" : Number(x.hum),
        wind: x.wind === "" || x.wind == null ? "" : Number(x.wind),
        by: x.by || "", action: x.action || "", memo: x.memo || "", created: Number(x.created) || 0, photo: String(x.photo || ""),
      };
      r.feel = htFeel(r.date, r.temp, r.hum, r.wind);
      return r;
    }).filter((x) => x.date);
  }
  // 시트가 최신 소스 — 단, 이 기기에서 방금(10분 이내) 기록해 아직 시트에 안 보이는 것은 남겨 둔다
  function getHeat() {
    if (_heat) return _heat;
    const remote = normalizeHeat(D.heatLogs || []);
    let local = [];
    try { local = normalizeHeat(JSON.parse(localStorage.getItem(HT_KEY) || "[]")); } catch (e) {}
    const ids = new Set(remote.map((x) => x.id));
    const fresh = local.filter((x) => !ids.has(x.id) && Date.now() - x.created < 10 * 60 * 1000);
    _heat = remote.length ? remote.concat(fresh) : local;
    return _heat;
  }
  let _pushHT = null;
  function saveHeat() {
    try { localStorage.setItem(HT_KEY, JSON.stringify(_heat)); } catch (e) {}
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK)) return;
    clearTimeout(_pushHT);
    _pushHT = setTimeout(() => {
      const deleted = _heatDeleted.slice(); _heatDeleted = [];
      fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "heatLogs", data: _heat, deleted }) })
        .catch((e) => console.warn("[GARDEN] 체감온도 기록 저장 실패:", e));
    }, 600);
  }
  function reHeat() { if (currentView() === "heat") app.innerHTML = views.heat(); }
  // 아지트 가드너 앱에서 넣은 기록도 같은 시트(heatLogs)에 들어와요 → 이 화면을 보는 동안 열 때 한 번 + 1분마다 시트를 다시 읽어요
  let _htPullAt = 0, _htPulling = false;
  function htPull(force) {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || _htPulling || (!force && Date.now() - _htPullAt < 20000)) return;
    _htPulling = true; _htPullAt = Date.now();
    fetch(url + (url.indexOf("?") >= 0 ? "&" : "?") + "action=heat&t=" + Date.now(), { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (!j || !Array.isArray(j.heatLogs)) return;
        const before = JSON.stringify((_heat || []).map((x) => x.id + x.temp + x.hum + x.time).sort());
        D.heatLogs = j.heatLogs; _heat = null;
        const after = JSON.stringify(getHeat().map((x) => x.id + x.temp + x.hum + x.time).sort());
        const busy = document.querySelector(".gmodal") || (document.getElementById("htFlow") && !document.getElementById("htFlow").hidden);
        if (before !== after && !busy) reHeat();
      })
      .catch(() => {})
      .finally(() => { _htPulling = false; });
  }
  setInterval(() => { if (currentView() === "heat" && document.visibilityState === "visible") htPull(true); }, 60 * 1000);

  /* ── 공휴일 — 관공서 공휴일(대체공휴일·임시공휴일 포함) ──
     온라인: Nager.Date 공개 API(대한민국 공휴일) → 이 기기에 저장
     예비: 아래 표(2026~2027, 같은 API 기준으로 확인) */
  const HT_HOLI_KO = {
    "New Year's Day": "신정", "Lunar New Year": "설날", "Independence Movement Day": "삼일절",
    "Labour Day": "노동절", "Children's Day": "어린이날", "Buddha's Birthday": "부처님오신날",
    "Local Election Day": "지방선거일", "Presidential Election Day": "대통령선거일", "National Assembly Election Day": "국회의원선거일",
    "Memorial Day": "현충일", "Constitution Day": "제헌절", "Liberation Day": "광복절", "Chuseok": "추석",
    "National Foundation Day": "개천절", "Hangul Day": "한글날", "Christmas Day": "성탄절",
  };
  // 날짜가 고정된 공휴일 — 실제 날짜와 다르면 대체공휴일로 표시
  const HT_HOLI_FIXED = { "신정": "01-01", "삼일절": "03-01", "노동절": "05-01", "어린이날": "05-05", "현충일": "06-06",
    "제헌절": "07-17", "광복절": "08-15", "개천절": "10-03", "한글날": "10-09", "성탄절": "12-25" };
  const HT_HOLI_BASE = {
    2026: [["01-01", "신정"], ["02-16", "설날"], ["02-17", "설날"], ["02-18", "설날"], ["03-02", "대체공휴일(삼일절)"],
      ["05-01", "노동절"], ["05-05", "어린이날"], ["05-25", "대체공휴일(부처님오신날)"], ["06-03", "지방선거일"],
      ["06-06", "현충일"], ["07-17", "제헌절"], ["08-17", "대체공휴일(광복절)"], ["09-24", "추석"], ["09-25", "추석"],
      ["09-26", "추석"], ["10-05", "대체공휴일(개천절)"], ["10-09", "한글날"], ["12-25", "성탄절"]],
    2027: [["01-01", "신정"], ["02-06", "설날"], ["02-08", "설날"], ["02-09", "대체공휴일(설날)"], ["03-01", "삼일절"],
      ["05-03", "대체공휴일(노동절)"], ["05-05", "어린이날"], ["05-13", "부처님오신날"], ["06-06", "현충일"],
      ["07-19", "대체공휴일(제헌절)"], ["08-16", "대체공휴일(광복절)"], ["09-14", "추석"], ["09-15", "추석"], ["09-16", "추석"],
      ["10-04", "대체공휴일(개천절)"], ["10-11", "대체공휴일(한글날)"], ["12-25", "성탄절"]],
  };
  const _htHoliFetched = {};
  function htHolidays(y) {
    let list = null;
    try { const s = localStorage.getItem("garden-holidays-" + y); if (s) list = JSON.parse(s); } catch (e) {}
    if (!list && HT_HOLI_BASE[y]) list = HT_HOLI_BASE[y].map(([md, n]) => [`${y}-${md}`, n]);
    if (!_htHoliFetched[y]) { _htHoliFetched[y] = true; htHoliFetch(y); }
    const map = {};
    (list || []).forEach(([d, n]) => { map[d] = map[d] ? map[d] : n; });
    return { map, online: !!list && !HT_HOLI_BASE[y] ? true : !!list };
  }
  async function htHoliFetch(y) {
    try {
      const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/KR`);
      if (!res.ok) return;
      const arr = await res.json();
      if (!Array.isArray(arr) || !arr.length) return;
      const list = arr.map((h) => {
        const ko = HT_HOLI_KO[h.name] || h.localName || h.name;
        const fixed = HT_HOLI_FIXED[ko];
        return [h.date, fixed && h.date.slice(5) !== fixed ? `대체공휴일(${ko})` : ko];
      });
      const before = localStorage.getItem("garden-holidays-" + y);
      const next = JSON.stringify(list);
      try { localStorage.setItem("garden-holidays-" + y, next); } catch (e) {}
      if (before !== next && currentView() === "heat" && y === _htY) reHeat();
    } catch (e) { /* 오프라인이면 예비 표 사용 */ }
  }

  /* ── 월 데이터 ── */
  const HT_DOW = ["일", "월", "화", "수", "목", "금", "토"];
  function htMonth(y, m) {
    const pad = (n) => (n < 10 ? "0" : "") + n;
    const ym = `${y}-${pad(m)}`;
    const holi = htHolidays(y).map;
    const last = new Date(y, m, 0).getDate();
    const today = issueTodayStr();
    const logs = getHeat().filter((x) => x.date.slice(0, 7) === ym).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
    const days = [];
    for (let d = 1; d <= last; d++) {
      const ds = `${ym}-${pad(d)}`, dow = new Date(y, m - 1, d).getDay();
      const recs = logs.filter((x) => x.date === ds);
      const max = recs.reduce((a, x) => (x.feel != null && (a == null || x.feel > a.feel) ? x : a), null);
      const off = dow === 0 || dow === 6 || !!holi[ds];
      days.push({ ds, d, dow, holi: holi[ds] || "", off, recs, max, past: ds <= today });
    }
    const work = days.filter((x) => !x.off);
    const measured = work.filter((x) => x.recs.length);
    const missing = work.filter((x) => x.past && !x.recs.length);
    const feels = logs.filter((x) => x.feel != null);
    const top = feels.reduce((a, x) => (!a || x.feel > a.feel ? x : a), null);
    const low = feels.reduce((a, x) => (!a || x.feel < a.feel ? x : a), null);
    const avg = feels.length ? Math.round(feels.reduce((s, x) => s + x.feel, 0) / feels.length * 10) / 10 : null;
    const lv = {};
    days.forEach((x) => { if (x.max) { const k = htLevel(x.max.feel, x.ds)[0]; lv[k] = (lv[k] || 0) + 1; } });
    const alertDays = days.filter((x) => x.max && HT_RANK[htLevel(x.max.feel, x.ds)[2]] >= 3).length;
    const offDays = days.filter((x) => x.off);
    return { y, m, ym, days, work, measured, missing, logs, top, low, avg, lv, alertDays, offDays, summer: htSummer(m) };
  }
  const htDayLabel = (ds) => { const d = new Date(ds + "T00:00:00"); return `${d.getMonth() + 1}/${d.getDate()}(${HT_DOW[d.getDay()]})`; };
  const htNum = (v, u) => (v === "" || v == null ? "—" : `${v}${u}`);

  function htCalendarHTML(r) {
    const first = new Date(r.y, r.m - 1, 1).getDay();
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(`<div class="ht-cal__d is-blank"></div>`);
    r.days.forEach((x) => {
      const lvl = x.max ? htLevel(x.max.feel, x.ds) : null;
      const cls = ["ht-cal__d", x.off ? "is-off" : "", x.dow === 0 || x.holi ? "is-red" : x.dow === 6 ? "is-sat" : "",
        x.ds === issueTodayStr() ? "is-today" : "", !x.off && x.past && !x.recs.length ? "is-miss" : ""].join(" ");
      cells.push(`<div class="${cls}">
        <div class="ht-cal__top"><b>${x.d}</b>${x.holi ? `<span class="ht-cal__h">${esc(x.holi)}</span>` : ""}</div>
        ${x.max ? `<div class="ht-cal__v ht-lv--${lvl[2]}">${x.max.feel}°<small>${lvl[0]}</small></div><div class="ht-cal__n">${x.recs.length}회 측정</div>`
          : x.off ? `<div class="ht-cal__n">${x.holi ? "공휴일" : "주말"}</div>`
          : x.past ? `<div class="ht-cal__n ht-cal__miss">미측정</div>` : ""}
      </div>`);
    });
    return `<div class="ht-cal">${HT_DOW.map((d, i) => `<div class="ht-cal__w ${i === 0 ? "is-red" : i === 6 ? "is-sat" : ""}">${d}</div>`).join("")}${cells.join("")}</div>`;
  }
  function htTableHTML(r, forPrint) {
    if (!r.logs.length) return `<p class="muted" style="margin:6px 0">이 달에 기록된 체감온도가 없습니다.</p>`;
    return `<div class="table-wrap"><table class="ht-table">
      <thead><tr><th>날짜</th><th>시간</th><th>장소</th><th class="num">기온</th><th class="num">습도</th>${r.summer ? "" : `<th class="num">풍속</th>`}<th class="num">체감</th><th>단계</th><th>기록자</th><th>조치 · 메모</th>${forPrint ? "" : "<th></th>"}</tr></thead>
      <tbody>${r.logs.map((x) => {
        const lv = htLevel(x.feel, x.date), i = getHeat().indexOf(x);
        return `<tr><td>${htDayLabel(x.date)}</td><td>${esc(x.time) || "—"}</td><td>${esc(x.place)}${x.zone ? ` · ${esc(x.zone)}` : ""}</td>
          <td class="num">${htNum(x.temp, "℃")}</td><td class="num">${htNum(x.hum, "%")}</td>${r.summer ? "" : `<td class="num">${htNum(x.wind, "m/s")}</td>`}
          <td class="num"><b>${x.feel == null ? "—" : x.feel + "℃"}</b></td><td><span class="ht-tag ht-lv--${lv[2]}">${lv[0]}</span></td>
          <td>${esc(x.by) || "—"}${x.photo && !forPrint ? ` <a class="ht-photo" href="${esc(x.photo.split(String.fromCharCode(10))[0])}" target="_blank" rel="noopener" title="온도계 사진 보기">사진</a>` : ""}</td><td>${esc([x.action, x.memo].filter(Boolean).join(" · ")) || "—"}</td>
          ${forPrint ? "" : `<td><button class="btn btn--sm" onclick="GARDEN.heatEdit(${i})">수정</button></td>`}</tr>`;
      }).join("")}</tbody></table></div>`;
  }
  function htHoliLine(r) {
    const h = r.days.filter((x) => x.holi);
    const wk = r.days.filter((x) => (x.dow === 0 || x.dow === 6) && !x.holi).length;
    return `주말 ${wk}일${h.length ? ` · 공휴일 ${h.length}일 (${h.map((x) => `${htDayLabel(x.ds)} ${esc(x.holi)}`).join(", ")})` : " · 공휴일 없음"}`;
  }
  function htStatsHTML(r) {
    const stat = (label, val, unit, sub, mod) =>
      `<div class="iss-stat"><div class="iss-stat__n ${mod || ""}">${val}<small>${unit}</small></div><div class="iss-stat__l">${label}</div>${sub ? `<div class="ht-sub">${sub}</div>` : ""}</div>`;
    const hot = r.summer ? r.top : r.low;
    return `<div class="iss-stats ht-stats">
      ${stat("근무일", r.work.length, "일", `주말·공휴일 ${r.offDays.length}일 제외`)}
      ${stat("측정한 날", r.measured.length, "일", r.missing.length ? `지난 근무일 중 미측정 ${r.missing.length}일` : "빠진 날 없음", r.missing.length ? "iss-stat__n--red" : "iss-stat__n--acid")}
      ${stat(r.summer ? "최고 체감" : "최저 체감", hot ? hot.feel : "—", hot ? "℃" : "", hot ? `${htDayLabel(hot.date)} ${esc(hot.time)} · ${esc(hot.place)}` : "기록 없음")}
      ${stat("평균 체감", r.avg != null ? r.avg : "—", r.avg != null ? "℃" : "", `총 ${r.logs.length}회 측정`)}
      ${stat("주의 이상", r.alertDays, "일", Object.keys(r.lv).map((k) => `${k} ${r.lv[k]}`).join(" · ") || "—", r.alertDays ? "iss-stat__n--red" : "")}
    </div>`;
  }
  const HT_BASIS = "체감온도: 5~9월 기상청 여름철 체감온도(기온·습도), 10~4월 기상청 겨울철 체감온도(기온·풍속). 단계: 여름 31℃ 관심 · 33℃ 주의 · 35℃ 경고 · 38℃ 위험(고용노동부 폭염 대응 기준), 겨울 -10℃ 주의 · -25℃ 경고 · -45℃ 위험. 공휴일: 관공서 공휴일(대체·임시공휴일 포함) 자동 반영.";

  // PDF용 — 밝은 A4 리포트
  function htPrintHTML(r) {
    return `<div class="ht-print">
      <div class="ht-print__head"><div><p>AGIT GARDEN · 산업안전보건</p><h1>${r.y}년 ${r.m}월 체감온도 기록</h1>
        <span>${htHoliLine(r)}</span></div><div class="ht-print__org">링키지랩 스낵앤가든사업팀<br/>카카오 판교아지트 조경</div></div>
      ${htStatsHTML(r)}
      <h2>월간 달력</h2>${htCalendarHTML(r)}
      <h2>측정 기록</h2>${htTableHTML(r, true)}
      <p class="ht-basis">${esc(HT_BASIS)}</p>
      <p class="ht-basis">출력일 ${issueTodayStr()}</p>
    </div>`;
  }
  // PDF 변환기(html2canvas)는 color(srgb …) · color-mix 를 못 읽음 → 계산된 색을 rgba 로 바꿔 둔다
  function htPdfColors(root) {
    const props = ["color", "backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "outlineColor", "textDecorationColor"];
    const toRgb = (v) => {
      const m = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/.exec(v);
      if (!m) return null;
      const c = (n) => Math.round(Math.min(1, Math.max(0, Number(n))) * 255);
      return `rgba(${c(m[1])}, ${c(m[2])}, ${c(m[3])}, ${m[4] == null ? 1 : m[4]})`;
    };
    [root, ...root.querySelectorAll("*")].forEach((el) => {
      const cs = getComputedStyle(el);
      props.forEach((p) => { const v = cs[p]; if (v && v.indexOf("color(") >= 0) { const r = toRgb(v); el.style[p] = r || "rgba(0,0,0,0)"; } });
    });
  }
  let _htPdfLib = null;
  function htLoadPdfLib() {
    if (window.html2pdf) return Promise.resolve();
    if (_htPdfLib) return _htPdfLib;
    _htPdfLib = new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
      s.onload = ok; s.onerror = () => { _htPdfLib = null; no(new Error("pdf lib")); };
      document.head.appendChild(s);
    });
    return _htPdfLib;
  }

  /* ── 크루 입력: 전체화면 단계형 (교체 기록하기와 같은 큰 버튼) ── */
  function htSteps() {
    const s = ["who", "place", "temp", "hum"];
    if (!htSummer(Number(_htF.date.slice(5, 7))) && _htF.place === "옥외") s.push("wind");
    s.push("check");
    return s;
  }
  function htFlowOpen() {
    const now = new Date();
    let me = ""; try { me = localStorage.getItem(HT_ME_KEY) || ""; } catch (e) {}
    const last = getHeat().slice().sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : -1))[0];
    _htF = { step: 0, by: me || currentUser(), place: "", zone: "", temp: last && last.temp !== "" ? last.temp : 24, hum: last && last.hum !== "" ? last.hum : 50,
      wind: 0, date: issueTodayStr(), time: `${_pad(now.getHours())}:${_pad(now.getMinutes())}`, done: false, wx: null };
    let el = document.getElementById("htFlow");
    if (!el) { el = document.createElement("div"); el.id = "htFlow"; el.className = "gg-flow ht-flow"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "체감온도 기록하기"); document.body.appendChild(el); }
    el.hidden = false; document.body.style.overflow = "hidden";
    htFlowRender();
  }
  function htFlowClose() { const el = document.getElementById("htFlow"); if (el) el.hidden = true; document.body.style.overflow = ""; }
  function htStepper(id, val, unit, step, min, max) {
    return `<div class="ht-step">
      <button type="button" class="ht-step__btn" data-dn="${id}" aria-label="${step} 내리기">−</button>
      <label class="ht-step__val"><input id="${id}" type="text" inputmode="decimal" value="${val}" aria-label="숫자 입력" data-min="${min}" data-max="${max}"/><span>${unit}</span></label>
      <button type="button" class="ht-step__btn" data-up="${id}" aria-label="${step} 올리기">+</button>
    </div>`;
  }
  function htFlowRender() {
    const C = _htF, el = document.getElementById("htFlow"), steps = htSteps(), k = steps[C.step];
    const top = `<div class="gg-ftop">
        <button class="back" type="button" id="h-back" ${C.step === 0 || C.done ? "hidden" : ""}>${SW_IC.back}뒤로</button>
        <div class="dots" aria-hidden="true">${C.done ? "" : steps.map((_, j) => `<i class="${j === C.step ? "on" : j < C.step ? "done" : ""}"></i>`).join("")}</div>
        <button class="x" type="button" id="h-x" aria-label="닫기">${SW_IC.x}</button></div>`;
    let body = "";
    const feel = htFeel(C.date, C.temp, C.hum, C.wind), lv = htLevel(feel, C.date);
    if (C.done) {
      body = `<div class="gg-donemark">${SW_IC.ok}</div><h2 class="center">기록했어요</h2>
        <div class="ht-result ht-lv--${lv[2]}"><span>체감온도</span><b>${feel}℃</b><em>${lv[0]}</em><p>${esc(lv[1])}</p></div>
        <button class="gg-primary" type="button" id="h-again">하나 더 기록하기</button><button class="gg-ghost" type="button" id="h-close">닫기</button>`;
    } else if (k === "who") {
      const names = [...new Set(getCrew().filter((c) => c.status !== "left" && !c.left).map((c) => c.name).filter(Boolean).concat(C.by ? [C.by] : []))];
      body = `<h2>누가 기록하나요?</h2><p class="hint">내 이름을 눌러요.</p>
        <div class="gg-bgrid three">${names.map((n) => `<button class="gg-bigbtn zone ${n === C.by ? "yes" : ""}" type="button" data-who="${esc(n)}">${esc(n)}</button>`).join("")}</div>
        <input class="gg-bigin" id="h-name" type="text" maxlength="12" placeholder="이름이 없으면 여기에 써요" aria-label="이름"/>
        <button class="gg-primary" type="button" id="h-name-ok" disabled>이 이름으로 할게요</button>`;
    } else if (k === "place") {
      body = `<h2>어디서 재요?</h2><div class="gg-bgrid">
        <button class="gg-bigbtn ${C.place === "실내" ? "yes" : ""}" type="button" data-place="실내"><svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7M5 10v10h14V10"/></svg>실내<small>사무실 · 로비 · 정원</small></button>
        <button class="gg-bigbtn ${C.place === "옥외" ? "yes" : ""}" type="button" data-place="옥외"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/></svg>옥외<small>테라스 · 외부 화단</small></button></div>
        <input class="gg-bigin" id="h-zone" type="text" maxlength="20" placeholder="자리 (선택) · 예: 5층 테라스" value="${esc(C.zone)}" aria-label="자리"/>`;
    } else if (k === "temp") {
      body = `<h2>온도는 몇 도예요?</h2><p class="hint">온도계에 보이는 숫자를 넣어요. − + 로 바꿀 수 있어요.</p>
        ${htStepper("h-temp", C.temp, "℃", 0.5, -30, 50)}
        ${C.place === "옥외" ? `<button class="gg-ghost" type="button" id="h-wx">${C.wx ? "날씨에서 다시 가져오기" : "지금 날씨에서 가져오기"}</button>` : ""}
        <button class="gg-primary" type="button" id="h-next">다음</button>`;
    } else if (k === "hum") {
      body = `<h2>습도는 몇 % 예요?</h2><p class="hint">온도계의 % 숫자를 넣어요.</p>
        ${htStepper("h-hum", C.hum, "%", 5, 0, 100)}
        <button class="gg-primary" type="button" id="h-next">다음</button>`;
    } else if (k === "wind") {
      const winds = [[0, "바람 없음", "나뭇잎이 안 흔들려요"], [2, "약한 바람", "나뭇잎이 살랑"], [5, "보통 바람", "작은 가지가 흔들려요"], [9, "강한 바람", "큰 가지가 흔들려요"]];
      body = `<h2>바람은 어때요?</h2><div class="gg-bgrid">${winds.map(([v, t, s]) =>
        `<button class="gg-bigbtn why ${Number(C.wind) === v ? "yes" : ""}" type="button" data-wind="${v}"><span class="wt">${t}</span><small>${s}</small></button>`).join("")}</div>`;
    } else if (k === "check") {
      body = `<h2>체감온도예요</h2>
        <div class="ht-result ht-lv--${lv[2]}"><span>체감온도</span><b>${feel == null ? "—" : feel + "℃"}</b><em>${lv[0]}</em><p>${esc(lv[1])}</p></div>
        <div class="gg-recap"><ul>
          <li><span>누가</span>${esc(C.by) || "—"}</li>
          <li><span>어디</span>${esc(C.place)}${C.zone ? " · " + esc(C.zone) : ""}</li>
          <li><span>온도</span>${C.temp}℃ · 습도 ${C.hum}%${htSteps().indexOf("wind") >= 0 ? ` · 바람 ${C.wind}m/s` : ""}</li>
          <li><span>날짜</span><div class="gg-datepick"><span class="date-show">${swDateLabel(C.date)} ${esc(C.time)}</span>
            <button type="button" class="date-chg" data-pick="h-date">날짜</button><input type="date" id="h-date" value="${C.date}" max="${issueTodayStr()}" aria-label="측정 날짜"/>
            <button type="button" class="date-chg" data-pick="h-time">시간</button><input type="time" id="h-time" value="${C.time}" aria-label="측정 시간"/></div></li></ul></div>
        <button class="gg-primary" type="button" id="h-send">${SW_IC.ok}기록하기</button>`;
    }
    el.innerHTML = top + `<div class="gg-fbody"><div class="gg-fstep" aria-live="polite">${body}</div></div>`;
    const $f = (s) => el.querySelector(s), on = (sel, fn) => el.querySelectorAll(sel).forEach(fn);
    const go = (d) => { C.step = Math.max(0, Math.min(htSteps().length - 1, C.step + d)); htFlowRender(); };
    $f("#h-x").onclick = htFlowClose;
    const bk = $f("#h-back"); if (bk) bk.onclick = () => go(-1);
    on("[data-who]", (b) => b.onclick = () => { C.by = b.dataset.who; try { localStorage.setItem(HT_ME_KEY, C.by); } catch (e) {} go(1); });
    const nm = $f("#h-name"); if (nm) nm.oninput = () => { $f("#h-name-ok").disabled = !nm.value.trim(); };
    const nok = $f("#h-name-ok"); if (nok) nok.onclick = () => { C.by = nm.value.trim(); try { localStorage.setItem(HT_ME_KEY, C.by); } catch (e) {} go(1); };
    const zn = $f("#h-zone"); if (zn) zn.oninput = () => { C.zone = zn.value; };
    on("[data-place]", (b) => b.onclick = () => { C.place = b.dataset.place; if (zn) C.zone = zn.value.trim(); go(1); });
    // − / + 와 직접 입력
    const clamp = (inp, v) => Math.min(Number(inp.dataset.max), Math.max(Number(inp.dataset.min), v));
    const bind = (id, key, step) => {
      const inp = $f("#" + id); if (!inp) return;
      const set = (v) => { const n = Math.round(clamp(inp, v) * 10) / 10; C[key] = n; inp.value = n; };
      inp.oninput = () => { const n = parseFloat(inp.value.replace(",", ".")); if (isFinite(n)) C[key] = clamp(inp, n); };
      inp.onblur = () => set(Number(C[key]) || 0);
      on(`[data-up="${id}"]`, (b) => b.onclick = () => set((Number(C[key]) || 0) + step));
      on(`[data-dn="${id}"]`, (b) => b.onclick = () => set((Number(C[key]) || 0) - step));
    };
    bind("h-temp", "temp", 0.5); bind("h-hum", "hum", 5);
    const nx = $f("#h-next"); if (nx) nx.onclick = () => go(1);
    on("[data-wind]", (b) => b.onclick = () => { C.wind = Number(b.dataset.wind); go(1); });
    const wx = $f("#h-wx"); if (wx) wx.onclick = async () => {
      wx.disabled = true; wx.textContent = "날씨 불러오는 중…";
      try {
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${WX_COORD.lat}&longitude=${WX_COORD.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m&wind_speed_unit=ms&timezone=Asia%2FSeoul`, { cache: "no-store" });
        const j = await res.json(), c = j.current;
        C.temp = Math.round(c.temperature_2m * 10) / 10; C.hum = Math.round(c.relative_humidity_2m); C.wind = Math.round(c.wind_speed_10m * 10) / 10; C.wx = true;
        toast(`${WX_COORD.name} 날씨를 넣었어요`);
      } catch (e) { toast("날씨를 불러오지 못했어요. 온도계 숫자를 넣어요", true); }
      htFlowRender();
    };
    on("[data-pick]", (b) => b.onclick = () => { const inp = $f("#" + b.dataset.pick); if (!inp) return; try { inp.showPicker(); } catch (e) { inp.focus(); inp.click(); } });
    const hd = $f("#h-date"); if (hd) hd.onchange = () => { if (hd.value && hd.value <= issueTodayStr()) C.date = hd.value; else toast("오늘이나 지난 날짜만 고를 수 있어요", true); htFlowRender(); };
    const ht = $f("#h-time"); if (ht) ht.onchange = () => { if (ht.value) C.time = ht.value; htFlowRender(); };
    const sd = $f("#h-send"); if (sd) sd.onclick = () => {
      const rec = normalizeHeat([{ id: htUid(), date: C.date, time: C.time, place: C.place || "실내", zone: C.zone, temp: C.temp, hum: C.hum,
        wind: htSteps().indexOf("wind") >= 0 ? C.wind : "", by: C.by, action: "", memo: "", created: Date.now() }])[0];
      getHeat().push(rec); saveHeat();
      _htY = Number(rec.date.slice(0, 4)); _htM = Number(rec.date.slice(5, 7));
      C.done = true; htFlowRender(); reHeat();
    };
    const ag = $f("#h-again"); if (ag) ag.onclick = htFlowOpen;
    const cl = $f("#h-close"); if (cl) cl.onclick = () => { htFlowClose(); reHeat(); };
    const hh = el.querySelector(".gg-fstep h2"); if (hh) { hh.setAttribute("tabindex", "-1"); hh.focus({ preventScroll: true }); }
  }

  /* ── 관리자 수정 폼 ── */
  function heatFormModal(i) {
    const x = getHeat()[i]; if (!x) return "";
    return `<div class="gmodal" id="heatModal">
      <div class="gmodal__bd" onclick="GARDEN.heatClose()"></div>
      <div class="gmodal__card">
        <div class="gmodal__head"><h3>체감온도 기록 수정</h3><button class="gmodal__x" onclick="GARDEN.heatClose()">×</button></div>
        <div class="gform">
          <div class="fld-row"><label class="fld"><span>날짜 *</span><input id="ht_date" type="date" value="${esc(x.date)}"/></label>
            <label class="fld"><span>시간</span><input id="ht_time" type="time" value="${esc(x.time)}"/></label></div>
          <div class="fld-row"><label class="fld"><span>장소</span><select id="ht_place">${["실내", "옥외"].map((p) => `<option ${p === x.place ? "selected" : ""}>${p}</option>`).join("")}</select></label>
            <label class="fld"><span>자리</span><input id="ht_zone" value="${esc(x.zone)}" placeholder="예: 5층 테라스"/></label></div>
          <div class="fld-row fld-row--3"><label class="fld"><span>기온(℃) *</span><input id="ht_temp" type="number" step="0.1" value="${esc(x.temp)}"/></label>
            <label class="fld"><span>습도(%)</span><input id="ht_hum" type="number" step="1" value="${esc(x.hum)}"/></label>
            <label class="fld"><span>풍속(m/s)</span><input id="ht_wind" type="number" step="0.1" value="${esc(x.wind)}"/></label></div>
          <div class="fld-row"><label class="fld"><span>기록자</span><input id="ht_by" value="${esc(x.by)}"/></label>
            <label class="fld"><span>조치</span><input id="ht_action" value="${esc(x.action)}" placeholder="예: 14시 20분 휴식 부여"/></label></div>
          <label class="fld"><span>메모</span><input id="ht_memo" value="${esc(x.memo)}"/></label>
          <p class="fld-note">체감온도는 저장할 때 자동으로 다시 계산돼요.</p>
        </div>
        <div class="gmodal__foot">
          <button class="btn btn--sm btn--danger" onclick="GARDEN.heatDelete(${i})">삭제</button><span class="gmodal__spacer"></span>
          <button class="btn btn--sm" onclick="GARDEN.heatClose()">취소</button>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.heatSave(${i})">저장</button>
        </div>
      </div></div>`;
  }

  // 가드너 현장 기록 버튼 (게임즈 가든과 같은 모양)
  const FB_ARROW = `<svg class="fa" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
  const FB_SWAP = `<span class="fi"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></span>`;
  const FB_HEAT = `<span class="fi"><svg viewBox="0 0 24 24"><path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0z"/><path d="M12 9v6"/></svg></span>`;
  function heatViewHTML() {
    const r = htMonth(_htY, _htM);
    return `
      <section class="view">
        <div class="page-head">
          <div><p class="eyebrow">Crew · 안전 · 산업안전보건</p><h2>체감온도기록</h2></div>
          <a class="btn btn--sm ht-back" href="#safety" style="margin-left:auto">← 산업안전보건</a>
        </div>
        <div class="ht-entry">
          <button type="button" class="fbtn fbtn--care fbtn--big" onclick="GARDEN.heatFlowOpen()">${FB_HEAT}<span class="ft"><b>체감온도 기록하기</b><small>온도계 숫자만 넣으면 끝 · 체감온도 자동 계산</small></span>${FB_ARROW}</button>
        </div>
        <div class="iss-period rp-period">
          <button class="iss-nav" onclick="GARDEN.heatStep(-1)" title="이전 달">←</button>
          <span class="iss-period__title">${r.y}년 ${r.m}월</span>
          <button class="iss-nav" onclick="GARDEN.heatStep(1)" title="다음 달">→</button>
          <button class="btn btn--sm rp-thismonth" onclick="GARDEN.heatStep(0)">이번 달</button>
          <div class="rp-actions"><button class="btn btn--primary btn--sm" id="htPdfBtn" onclick="GARDEN.heatPdf()">PDF 다운로드</button></div>
        </div>
        ${htStatsHTML(r)}
        <div class="dash-card">
          <div class="card-head"><h3>${r.m}월 달력</h3><span class="asof">${htHoliLine(r)}</span></div>
          ${htCalendarHTML(r)}
          ${r.missing.length ? `<p class="ht-missline">미측정 근무일 · ${r.missing.map((x) => htDayLabel(x.ds)).join(", ")}</p>` : ""}
        </div>
        <div class="dash-card" style="margin-top:16px">
          <div class="card-head"><h3>측정 기록</h3><span class="chip-mono">${r.logs.length}</span></div>
          ${htTableHTML(r, false)}
        </div>
        <p class="ht-basis">${esc(HT_BASIS)}</p>
      </section>`;
  }

  /* ===== 설정 — 계정 · 권한 (관리자만) =====
     managers 탭: name · id(로그인 아이디) · pin(비밀번호) · role · updated
     역할: 관리자(모든 수정·삭제 + 설정) / 담당자(기록 보기·등록, 수정·삭제는 관리자 확인) / 가드너(로그인하면 현장 기록 화면) */
  const ROLE_KEY = "garden-entry-role";
  const ROLES = [
    ["관리자", "모든 기록을 수정·삭제하고 이 설정 화면을 열 수 있어요"],
    ["담당자", "기록을 보고 등록해요. 수정·삭제는 관리자 확인이 필요해요"],
    ["가드너", "로그인하면 현장 기록 화면이 바로 열려요"],
  ];
  let _mgrs = null, _mgrsLoading = false;
  function currentRole() { try { return localStorage.getItem(ROLE_KEY) || ""; } catch (e) { return ""; } }
  const isAdminRole = () => currentRole() === "관리자";
  function normalizeMgrs(arr) {
    return (arr || []).map((m) => ({
      name: String(m.name || "").trim(), id: String(m.id || "").trim(), pin: String(m.pin == null ? "" : m.pin).trim(),
      role: ROLES.some((r) => r[0] === m.role) ? m.role : "담당자", updated: String(m.updated || "").slice(0, 10),
    })).filter((m) => m.name || m.pin);
  }
  function stLoad(force) {
    if ((_mgrs && !force) || _mgrsLoading) return;
    _mgrsLoading = true;
    loadManagers().then((list) => { _mgrs = normalizeMgrs(list); }).finally(() => { _mgrsLoading = false; if (currentView() === "settings") app.innerHTML = views.settings(); });
  }
  function stSave() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url) { toast("시트 연결이 없어 저장할 수 없어요", true); return; }
    fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ type: "managers", data: _mgrs }) })
      .catch((e) => { console.warn("[GARDEN] 계정 저장 실패:", e); toast("저장 실패 — 다시 시도해 주세요", true); });
  }
  const stDay = (s) => { if (!s) return "—"; const [y, m, d] = s.split("-"); return `${y}. ${+m}. ${+d}.`; };
  function settingsViewHTML() {
    const head = `<div class="page-head"><div><p class="eyebrow">System · 설정</p><h2>관리자 설정</h2></div></div>`;
    if (!isAdminRole() && !_adminOK) {
      return `<section class="view">${head}
        <div class="dash-card st-lock"><h3>관리자만 볼 수 있어요</h3>
          <p class="muted">관리자 계정으로 들어오거나, 관리자 비밀번호를 한 번 확인하면 열려요.</p>
          <button class="btn btn--primary btn--sm" onclick="GARDEN.settingsUnlock()">관리자 확인</button></div></section>`;
    }
    if (!_mgrs) { stLoad(); return `<section class="view">${head}<div class="dash-card"><p class="muted">계정 목록을 불러오는 중…</p></div></section>`; }
    const me = (() => { try { return localStorage.getItem(WHO_KEY) || ""; } catch (e) { return ""; } })();
    const rows = _mgrs.map((m, i) => `<div class="st-row">
        <div class="st-who"><b>${esc(m.name) || "(이름 없음)"}</b><span>비밀번호 <code class="st-pin">${esc(m.pin) || "(없음)"}</code>${m.name === me ? " · 나" : ""}</span></div>
        <span class="st-role st-role--${m.role === "관리자" ? "admin" : m.role === "가드너" ? "crew" : "mgr"}">${esc(m.role)}</span>
        <span class="st-date">${stDay(m.updated)}</span>
        <div class="st-acts"><select class="st-rolesel" aria-label="${esc(m.name)} 역할" onchange="GARDEN.settingsRole(${i}, this.value)">${ROLES.map(([r]) => `<option ${r === m.role ? "selected" : ""}>${r}</option>`).join("")}</select>
          <button class="btn btn--sm" onclick="GARDEN.settingsPw(${i})">비밀번호 변경</button>
          <button class="btn btn--sm btn--danger" onclick="GARDEN.settingsDelete(${i})">삭제</button></div>
      </div>`).join("");
    return `<section class="view">${head}
      <div class="st-roles">${ROLES.map(([r, d]) => `<div><b>${r}</b><span>${d}</span></div>`).join("")}</div>
      <div class="st-list">
        <div class="st-row st-row--h"><span>이름 · 비밀번호</span><span>역할</span><span>마지막 변경</span><span></span></div>
        ${rows || `<div class="st-row"><span class="muted">등록된 계정이 없어요. 아래에서 추가해 주세요.</span></div>`}
      </div>
      <div class="dash-card st-add">
        <div class="card-head"><h3>계정 추가</h3></div>
        <div class="gform">
          <div class="fld-row"><label class="fld"><span>이름 *</span><input id="st_name" placeholder="예: 김가든" autocomplete="off"/></label></div>
          <div class="fld-row"><label class="fld"><span>비밀번호 * (4자 이상)</span><input id="st_pw" type="password" autocomplete="new-password"/></label>
            <label class="fld"><span>비밀번호 확인 *</span><input id="st_pw2" type="password" autocomplete="new-password"/></label></div>
          <div class="st-radios" role="radiogroup" aria-label="역할">${ROLES.map(([r], j) => `<label><input type="radio" name="st_role" value="${r}" ${j === 1 ? "checked" : ""}/> ${r}</label>`).join("")}</div>
        </div>
        <div class="st-foot"><button class="btn btn--primary btn--sm" onclick="GARDEN.settingsAdd()">계정 만들기</button>
          <button class="btn btn--sm" onclick="GARDEN.settingsReload()">↻ 다시 불러오기</button></div>
        <p class="fld-note">저장하면 바로 비밀번호로 로그인할 수 있어요(아이디 없음). 비밀번호는 시트(managers 탭)에 저장돼요.</p>
      </div>
    </section>`;
  }

  const views = {
    dashboard() {
      if (_booting && !getCrew().length) return dashSkeleton();
      const recent = getIssues().map((x, i) => ({ x, i }))
        .sort((a, b) => (a.x.date < b.x.date ? 1 : -1)).slice(0, 5);
      const recentRows = recent.length
        ? recent.map(({ x, i }) => {
            const done = x.status === "완료";
            return `<div class="dri-row" onclick="GARDEN.issueOpen(${i})">
              <span class="dri-date">${esc(x.date) ? esc(x.date).slice(5) : "—"}</span>
              <span class="dri-loc"><span class="iss-chip-b">${esc(x.building)}</span>${x.location ? `<span class="dri-place">${esc(x.location)}</span>` : ""}</span>
              <span class="dri-title">${esc(x.detail) || "제목 없음"}</span>
              <span class="iss-row__urg" data-u="${esc(x.urgency)}">${esc(x.urgency)}</span>
              <span class="iss-tag ${done ? "iss-tag--done" : ""}">${esc(x.status)}</span>
            </div>`;
          }).join("")
        : `<p class="muted" style="margin:8px 4px">등록된 식물 이슈가 없습니다.</p>`;
      const cs = dashCrewStats(), is = dashIssueStats();
      const top = is.top[0], second = is.top[1];
      return `
        <section class="view">
          ${dashHello()}
          <div class="dash-bento">
            <div class="bt bt--accent">
              <span class="bt__lbl">근무 인원</span>
              <span class="bt__big">${cs.total}<small>명</small></span>
              <span class="bt__sub">장애 ${cs.dis} · 비장애 ${cs.non}${cs.uncl ? ` · 미분류 ${cs.uncl}` : ""}</span>
            </div>
            <div class="bt bt-wx" id="wxWidget" aria-live="polite" title="경기 성남시 분당구 · 매일 자동 갱신">
              <span class="bt__lbl">오늘 날씨 · ${WX_COORD.name}</span>
              <div id="wxBody"><div class="wxw__left">
                <div class="wxw__temp"><span class="wxw__ico">⏳</span><span class="wxw__deg">--°</span></div>
                <div class="wxw__feel">불러오는 중…</div></div></div>
            </div>
            ${dashNoticeTile()}
            <div class="bt bt--s2 bt--r2">
              <div class="bt__row"><span class="bt__lbl">최근 식물 이슈</span><a class="bt__more" href="#issues">전체 보기 →</a></div>
              <div class="dri-list">${recentRows}</div>
            </div>
            <a class="bt bt--link" href="#issues">
              <span class="bt__lbl">미완료 이슈</span>
              <span class="bt__big">${is.open}<small>건</small></span>
              ${is.open ? `<span class="bt-pill bt-pill--warn">처리 중</span>` : `<span class="bt-pill">모두 완료</span>`}
              <span class="bt__sub muted">이번 달 등록 ${is.month}건</span>
            </a>
            <div class="bt">
              <span class="bt__lbl">많이 나온 이슈 · 최근 3개월</span>
              ${top ? `<span class="bt__word">${esc(top[0])}</span>
                <span class="bt__sub muted">${top[1]}건${second ? ` · ${esc(second[0])} ${second[1]}건` : ""}</span>`
                : `<span class="bt__sub muted">기록된 이슈가 없어요</span>`}
            </div>
            ${dashCrewRing(cs)}
          </div>
        </section>`;
    },

    crew() {
      /* 1안 깔끔한 표 — 숫자 한 줄 · 표 한 장(이름 누르면 팝업) · 메모는 눌러야 보임 · 함께했던 크루는 따로 */
      if (_booting && !getCrew().length) return crewSkeleton();
      const list = getCrew();
      const ix = list.map((c, i) => ({ c, i }));
      const working = ix.filter(({ c }) => c.status !== "out").sort((a, b) => (a.c.status === "leave") - (b.c.status === "leave") || String(a.c.since || "").localeCompare(String(b.c.since || "")));
      const outs = ix.filter(({ c }) => c.status === "out").sort((a, b) => String(b.c.left || "").localeCompare(String(a.c.left || "")));
      const active = list.filter((c) => c.status === "active");
      const disN = active.filter(cmDis).length;
      const avg = active.length ? Math.round(active.reduce((s, c) => s + cmMonths(c), 0) / active.length) : 0;
      const seg = _crewSeg;

      const head = (out) => `<tr><th>이름</th><th>구분</th><th>장애유형</th><th class="ct-m">입사일</th><th>근속</th><th class="ct-m">${out ? "퇴사일" : "다음 입사 기념일"}</th></tr>`;
      const row = ({ c, i }) => {
        const out = c.status === "out", a = out ? null : cmAnniv(c);
        const tg = cmTags(c);
        const q = [c.name, c.role, c.store, c.disability, tg.join(" "), c.memo].join(" ").toLowerCase();
        const memo = c.memo ? `<button class="ct-mb" onclick="event.stopPropagation();this.nextElementSibling.classList.toggle('is-open')">메모</button><span class="ct-mt">${esc(c.memo)}</span>` : "";
        return `<tr class="${out ? "is-out" : ""}" data-q="${esc(q)}" onclick="GARDEN.crewPop(${i})" tabindex="0" onkeydown="if(event.key==='Enter')GARDEN.crewPop(${i})">
          <td><b class="ct-nm">${esc(c.name)}</b>${c.status === "leave" ? `<span class="ct-chip">휴직</span>` : ""}${memo}</td>
          <td>${esc(c.role || "-")}${tg.length ? `<small>${esc(tg.join(", "))}</small>` : ""}</td>
          <td>${esc(c.disability || "-")}</td>
          <td class="ct-n ct-m">${esc(cmDot(c.since))}</td>
          <td class="ct-n">${cmTen(cmMonths(c))}</td>
          <td class="ct-n ct-m">${out ? esc(cmDot(c.left)) : a ? `${a.n}주년 ${a.left === 0 ? "오늘" : "D-" + a.left}` : "-"}</td>
        </tr>`;
      };
      const table = (rows, id, out) => `<div class="ct-wrap"><table class="ct">${head(out)}<tbody id="${id}">${rows.map(row).join("")}</tbody></table></div>`;

      return `
        <section class="view ct-view">
          <div class="page-head">
            <div><p class="eyebrow">Crew</p><h2>크루 로스터</h2></div>
            <button class="btn btn--primary btn--sm" onclick="GARDEN.crewAddOpen()">＋ 크루 등록</button>
          </div>
          <div class="ct-sum">
            <div><b>${active.length}명</b><span>지금 근무</span></div>
            <div><b>${disN}명</b><span>장애 크루 (${active.length ? Math.round((disN / active.length) * 100) : 0}%)</span></div>
            <div><b>${avg}개월</b><span>평균 근속</span></div>
            <div><b>${outs.length}명</b><span>함께했던 크루</span></div>
          </div>
          <div class="rs-tools">
            <div class="rs-seg">${[["work", `재직 ${working.length}`], ["out", `퇴사 ${outs.length}`], ["all", "전체"]].map(([k, t]) =>
              `<button class="${seg === k ? "is-on" : ""}" onclick="GARDEN.crewSeg('${k}')">${t}</button>`).join("")}</div>
            <input class="searchbox" placeholder="이름, 장애유형, 메모 검색" oninput="GARDEN.filterCrew(this.value)"/>
          </div>
          ${seg !== "out" ? (working.length ? table(working, "crewBody", false) : `<p class="muted">재직 중인 크루가 없어요.</p>`) : ""}
          ${outs.length && seg !== "work" ? `${seg === "all" ? `<p class="ct-sec">함께했던 크루 ${outs.length}명</p>` : ""}${table(outs, "crewOutBody", true)}` : ""}
          ${outs.length && seg === "work" ? `<button class="rs-more" onclick="GARDEN.crewSeg('all')">함께했던 크루 ${outs.length}명 보기 ▾</button>` : ""}
        </section>`;
    },

    schedule() {
      /* 2안 요일 칸반 — 월~금 기둥 · 영역별 카드 · 아래 다가오는 일정 / 지난 변동사항 */
      const b = getBoard();
      const today = new Date(_now.getFullYear(), _now.getMonth(), _now.getDate());
      const dow = today.getDay();
      const wkend = dow === 0 || dow === 6;
      const mon = new Date(today);
      mon.setDate(today.getDate() + (dow === 0 ? 1 : dow === 6 ? 2 : 1 - dow) + _skWeek * 7);
      const dOf = (i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return d; };
      const iso = (d) => `${d.getFullYear()}-${_pad(d.getMonth() + 1)}-${_pad(d.getDate())}`;
      const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
      const focus = _skWeek === 0 ? (wkend ? 0 : dow - 1) : -1;
      const exMap = {}; (b.exceptions || []).forEach((e) => { exMap[e.date] = e.label; });
      const dot = (a) => `<i class="sk-dot" style="--ac:${a.color}"></i>`;

      const legend = b.areas.map((a, ai) => `<span class="sk-leg">${dot(a)}<span class="sk-leg__t" contenteditable="true" spellcheck="false"
          data-a="${ai}" onblur="GARDEN.wbArea(this)" onkeydown="GARDEN.wbKey(event,this)">${esc(a.name)}</span>${b.areas.length > 1 ? `<button class="sk-x" title="영역 삭제" onclick="GARDEN.wbDelArea(${ai})">×</button>` : ""}</span>`).join("");

      const cols = b.days.map((d, di) => {
        const dt = dOf(di), ds = iso(dt), on = di === focus;
        const n = b.areas.reduce((s, a) => s + (a.cells[d.key] || []).length, 0);
        const tags = [HOLIDAYS[ds] ? `<div class="sk-ev sk-ev--hol">${esc(HOLIDAYS[ds])}</div>` : "",
          exMap[ds] ? `<button class="sk-ev" onclick="GARDEN.wbException('${ds}')" title="수정 / 삭제">📌 ${esc(exMap[ds])}</button>` : ""].join("");
        const cards = b.areas.map((a, ai) => {
          const it = a.cells[d.key] || [];
          if (!it.length) return "";
          return `<div class="sk-tk">
            <div class="sk-tk__h">${dot(a)}<span>${esc(a.name)}</span><button class="sk-tk__add" title="${esc(a.name)}에 추가" onclick="GARDEN.wbAdd(${ai},'${d.key}')">＋</button></div>
            <ul>${it.map((t, ii) => `<li class="wbitem"><span class="wbitem__t" contenteditable="true" spellcheck="false"
                data-a="${ai}" data-day="${d.key}" data-i="${ii}" onblur="GARDEN.wbEdit(this)" onkeydown="GARDEN.wbKey(event,this)">${esc(t)}</span><button class="sk-x" title="삭제" onclick="GARDEN.wbDel(${ai},'${d.key}',${ii})">×</button></li>`).join("")}</ul>
          </div>`;
        }).join("");
        const adds = b.areas.map((a, ai) => (a.cells[d.key] || []).length ? "" :
          `<button class="sk-add" onclick="GARDEN.wbAdd(${ai},'${d.key}')">＋ ${esc(a.name)}</button>`).join("");
        return `<div class="sk-col ${on ? "is-on" : ""}">
          <div class="sk-col__h"><div><b>${d.label}</b><small>${md(dt)}${on ? (wkend ? " · 다음 근무" : " · 오늘") : ""}</small></div><span class="sk-num">${n}</span></div>
          ${tags}${cards}${adds ? `<div class="sk-adds">${adds}</div>` : ""}
        </div>`;
      }).join("");

      // 다가오는 일정 / 지난 변동사항
      const tIso = iso(today);
      const evs = (b.exceptions || []).map((e) => ({ d: e.date, t: e.label, ex: true }));
      Object.keys(HOLIDAYS).forEach((k) => { if (!exMap[k]) evs.push({ d: k, t: HOLIDAYS[k], ex: false }); });
      evs.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
      const dd = (s) => Math.round((new Date(s + "T00:00:00") - today) / 864e5);
      const fut = evs.filter((e) => e.d >= tIso).slice(0, 5);
      const past = evs.filter((e) => e.d < tIso && e.ex).slice(-3).reverse();
      const evRow = (e, badge, hot, muted) => {
        const inner = `<span class="sk-dd ${hot ? "is-hot" : ""}">${badge}</span><b>${e.d.slice(5).replace("-", "/")}</b><span class="${muted ? "is-muted" : ""} ${e.ex ? "" : "is-hol"}">${esc(e.t)}</span>`;
        return e.ex ? `<li><button class="sk-row" onclick="GARDEN.wbException('${e.d}')" title="수정 / 삭제">${inner}</button></li>` : `<li><div class="sk-row">${inner}</div></li>`;
      };
      const upHtml = fut.length ? fut.map((e) => { const k = dd(e.d); return evRow(e, k === 0 ? "오늘" : "D-" + k, k <= 14, false); }).join("")
        : `<li class="sk-empty">다가오는 일정이 없어요.</li>`;
      const pastHtml = past.map((e) => evRow(e, -dd(e.d) + "일 전", false, true)).join("");
      const wkName = _skWeek === 0 ? "이번 주" : _skWeek === 1 ? "다음 주" : _skWeek === -1 ? "지난 주" : (_skWeek > 0 ? _skWeek + "주 뒤" : -_skWeek + "주 전");

      return `
        <section class="view sk">
          <div class="page-head">
            <div><p class="eyebrow">Crew · Schedule</p><h2>업무 스케줄</h2></div>
            <div class="seg">
              <button class="btn btn--sm" onclick="GARDEN.wbReset()">초기화</button>
              <button class="btn btn--primary btn--sm" onclick="GARDEN.wbAddArea()">＋ 영역 추가</button>
            </div>
          </div>
          <div class="sk-wk">
            <div class="sk-wk__nav">
              <button onclick="GARDEN.skWeek(-1)" title="이전 주">‹</button>
              <span class="sk-wk__rng">${wkName} ${md(dOf(0))} – ${md(dOf(4))}</span>
              <button onclick="GARDEN.skWeek(1)" title="다음 주">›</button>
              ${_skWeek !== 0 ? `<button class="sk-wk__now" onclick="GARDEN.skWeek(0)">이번 주로</button>` : ""}
            </div>
            <div class="sk-legs">${legend}</div>
          </div>
          <div class="sk-kb">${cols}</div>
          <div class="sk-below">
            <div class="sk-pan">
              <div class="sk-pan__h"><p class="sk-lbl">다가오는 일정</p><button class="sk-pan__btn" onclick="GARDEN.skAddEx()">＋ 변동사항</button></div>
              <ol class="sk-list">${upHtml}</ol>
            </div>
            <div class="sk-pan">
              <div class="sk-pan__h"><p class="sk-lbl">지난 변동사항 · 특이사항</p></div>
              <ol class="sk-list">${pastHtml}
                <li><div class="sk-row"><span class="sk-dd sk-dd--memo">메모</span><b></b><span class="wbnote__t" contenteditable="true" spellcheck="false" data-ph="특이사항을 적어 주세요" onblur="GARDEN.wbNote(this)">${esc(b.note || "")}</span></div></li>
              </ol>
            </div>
          </div>
        </section>`;
    },

    sales() {
      return `
        <section class="view">
          <div class="page-head">
            <div><p class="eyebrow">Operation</p><h2>매출 리포트</h2></div>
          </div>
          <div class="dash-grid">${bars(D.storeSales)}${spark(D.weekTrend)}</div>
        </section>`;
    },

    monthly() {
      const cur = mbCur();
      const meN = currentUser();
      const body = cur
        ? `<div class="mb-lay">${mbTimeline(cur)}<div class="mb-main" id="mbMain">${mbCard(cur.x, cur.i)}</div></div>`
        : _booting ? sproutLoader("월간 리뷰 불러오는 중")
        : `<div class="mr-empty">
             <span class="mr-empty__mark">01</span>
             <p>첫 월간 리뷰를 시작해 보세요.</p>
             <span class="mr-empty__sub">＋ 리뷰 열기 로 이번 달 리뷰를 만들면 운영 리뷰와 카카오 코멘트를 바로 남길 수 있어요.</span>
           </div>`;
      return `
        <section class="view mr-view mb-view">
          <div class="mr-top">
            <div class="mr-top__l">
              <p class="mr-eyebrow">KAKAO<span>×</span>LINKAGELAB · MONTHLY REVIEW</p>
              <h2 class="mr-title">월간 리뷰 보드</h2>
            </div>
            <div class="mr-top__r">
              <a class="mr-drive" href="${MONTHLY_DRIVE_URL}" target="_blank" rel="noopener">
                <span class="mr-drive__ic">↗</span><span class="mr-drive__t">리뷰 자료 드라이브</span></a>
              <button class="mr-new" onclick="GARDEN.monthlyAddOpen()"><span>＋</span> 리뷰 열기</button>
            </div>
          </div>
          ${body}
        </section>`;
    },

    swaps() {
      const all = getSwaps();
      if (_swSel && !all.some((x) => x.id === _swSel)) _swSel = null;
      if (!_swSel && all.length && !swNarrow()) {
        const top = all.slice().sort((a, b) => ((a.date || a.planDate) < (b.date || b.planDate) ? 1 : -1))[0];
        _swSel = top.id;
      }
      return `
        <section class="view gg-view">
          <div class="gg-layout">
            <div class="gg-main">
              <div class="gg-head">
                <div><h1>아지트 식물 교체</h1></div>
                <button type="button" class="gg-rec" onclick="GARDEN.swapFlowOpen()"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>교체 기록하기</button>
              </div>
              ${swSummary(all)}
              ${swBoardHTML(all)}
            </div>
            <aside class="gg-detail" id="ggDetail" aria-label="교체 상세">${swDetailHTML()}</aside>
          </div>
          <div class="gg-scrim" id="ggScrim" onclick="GARDEN.swapDetailClose()"></div>
        </section>`;
    },

    report() {
      return `
        <section class="view mr-view rp-view">
          ${monthlyReportHTML()}
        </section>`;
    },

    plants() {
      if (!_plantAdmin && _plantTab === "input") _plantTab = "matrix";
      const round = curRound();
      const allZones = activeZones().flatMap((g) => g.zones);
      const total = allZones.length;
      const done = allZones.filter((z) => gradeOf(z, round)).length;
      const pctDone = total ? Math.round((done / total) * 100) : 0;
      const RCR = 2 * Math.PI * 30;

      const tabDefs = _plantAdmin
        ? [["input", "점검 입력"], ["matrix", "현황 매트릭스"], ["stats", "통계 요약"]]
        : [["matrix", "현황 매트릭스"], ["stats", "통계 요약"]];
      const tabs = tabDefs
        .map(([k, l]) => `<button class="ptab ${_plantTab === k ? "is-on" : ""}" onclick="GARDEN.plantTab('${k}')">${l}</button>`).join("");
      const roundSel = (D.plantRounds || [])
        .map((r) => `<button class="pround ${r === round ? "is-on" : ""}" onclick="GARDEN.plantRound('${r}')">${r}</button>`).join("");

      let body;
      if (_plantTab === "input" && _plantAdmin) body = `<div class="proundbar"><span class="proundbar__lbl">점검 회차</span>${roundSel}</div>${plantInputBody(round)}`;
      else if (_plantTab === "stats") body = `<div class="proundbar"><span class="proundbar__lbl">회차</span>${roundSel}</div>${plantStatsBody(round)}`;
      else body = plantMatrixBody();

      return `
        <section class="view">
          <div class="page-head">
            <div><p class="eyebrow">Crew · 식물 관리</p><h2>식물 상태 점검</h2></div>
            <div class="seg">
              ${_plantAdmin
                ? `<span class="plant-admin-badge">관리자</span><button class="btn btn--sm" onclick="GARDEN.plantReset()">초기화</button><button class="btn btn--sm" onclick="GARDEN.plantAdminExit()">관리자 해제</button>`
                : `<button class="btn btn--sm btn--primary" onclick="GARDEN.plantAdminOpen()">관리자 모드</button>`}
            </div>
          </div>
          <div class="phead">
            <div class="phead__prog">
              <svg class="pring" viewBox="0 0 72 72">
                <circle class="pring__bg" cx="36" cy="36" r="30"/>
                <circle class="pring__fg" cx="36" cy="36" r="30" stroke-dasharray="${(pctDone / 100) * RCR} ${RCR}" transform="rotate(-90 36 36)"/>
                <text class="pring__t" x="36" y="40" text-anchor="middle">${pctDone}%</text>
              </svg>
              <div class="phead__meta">
                <div class="phead__round">${round} 점검</div>
                <div class="phead__done">완료 <b>${done}</b> / ${total}개 구역</div>
              </div>
            </div>
            <div class="ptabs">${tabs}</div>
          </div>
          ${body}
        </section>`;
    },

    zones() { return window.ZONES ? ZONES.html() : ""; },

    floors() {
      return `
        <section class="view">
          <div class="page-head">
            <div><p class="eyebrow">Crew · 시설</p><h2>각층 현황</h2></div>
            <div class="seg">
              <a class="btn btn--sm" href="https://drive.google.com/drive/folders/${FLOOR_PARENT}" target="_blank" rel="noopener">🔗 드라이브 열기</a>
              <button class="btn btn--primary btn--sm" onclick="GARDEN.loadFloors(true)">↻ 새로고침</button>
            </div>
          </div>
          <div id="floorsBody">${_floorsCache ? floorsRender(_floorsCache) : floorsSkeleton()}</div>
        </section>`;
    },

    heat() { setTimeout(() => htPull(false), 0); return heatViewHTML(); },
    sla() { return window.SLA ? SLA.html() : ""; },
    settings() { return settingsViewHTML(); },
    safety() {
      const manual = _safetyCache && _safetyCache.manual;
      const cfgFolder = (window.CONFIG && window.CONFIG.SAFETY_FOLDER_URL) || "";
      const folderUrl = cfgFolder || (_safetyCache && _safetyCache.folderUrl) || "";
      const signUrl = (window.CONFIG && window.CONFIG.CREW_SIGN_URL) || "";
      const meetingList = getSafetyMeetings();
      const meetingsAll = meetingList.map((m, i) => ({ m, i })).sort((a, b) => (a.m.date < b.m.date ? 1 : -1));
      const meetingsShown = _safetyExpand.meetings ? meetingsAll : meetingsAll.slice(0, SAFETY_BOARD_LIMIT);
      const meetingCards = meetingsShown.length
        ? meetingsShown.map(({ m, i }) => safetyMeetingCard(m, i)).join("")
        : `<p class="muted" style="margin:6px 0">등록된 회의 기록이 없습니다.</p>`;
      const checkList = getSafetyChecks();
      const checksAll = checkList.map((c, i) => ({ c, i })).sort((a, b) => (a.c.date < b.c.date ? 1 : -1));
      const checksShown = _safetyExpand.checks ? checksAll : checksAll.slice(0, SAFETY_BOARD_LIMIT);
      const checkCards = checksShown.length
        ? checksShown.map(({ c, i }) => safetyCheckCard(c, i)).join("")
        : `<p class="muted" style="margin:6px 0">등록된 점검 기록이 없습니다.</p>`;
      const incidentList = getIncidents();
      const incidentsAll = incidentList.map((x, i) => ({ x, i })).sort((a, b) => (a.x.date < b.x.date ? 1 : -1));
      const incidentsShown = _safetyExpand.incidents ? incidentsAll : incidentsAll.slice(0, SAFETY_BOARD_LIMIT);
      const incidentCards = incidentsShown.length
        ? incidentsShown.map(({ x, i }) => incidentCard(x, i)).join("")
        : `<p class="muted" style="margin:6px 0">등록된 사고 이력이 없습니다.</p>`;

      return `
        <section class="view">
          <div class="page-head">
            <div><p class="eyebrow">Crew · 안전</p><h2>산업안전보건</h2></div>
            <div class="seg" style="margin-left:auto;flex-wrap:wrap">
              <a class="btn btn--sm sf-quick sf-heat" href="#heat" title="체감온도기록 열기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0z"/><path d="M12 9v6"/></svg>체감온도기록</a>
              <a class="btn btn--sm sf-quick" id="safetyFolderBtn" href="${folderUrl || "#"}"
                 target="_blank" rel="noopener"${folderUrl ? "" : ' style="display:none"'}>📁 안전매뉴얼 폴더</a>
              ${signUrl ? `<a class="btn btn--sm sf-quick" href="${signUrl}" target="_blank" rel="noopener">✍️ 교육 서명 받기</a>` : ""}
              <button class="btn btn--primary btn--sm" onclick="GARDEN.loadSafetyFiles(true)">↻ 새로고침</button>
            </div>
          </div>

          <div class="dash-card sf-card">
            <div class="card-head"><h3>안전매뉴얼</h3>
              ${folderUrl ? `<a class="chip-mono sf-folder" href="${folderUrl}" target="_blank" rel="noopener">🔗 드라이브 폴더</a>` : ""}</div>
            <div id="safetyManualBody">${manual ? safetyManualBody(manual, folderUrl) : safetySkeleton()}</div>
          </div>

          <div class="sf-grid" style="margin-top:16px">
            <div class="dash-card">
              <div class="card-head"><h3>정기회의</h3>
                <button class="btn btn--primary btn--sm" style="margin-left:auto" onclick="GARDEN.safetyMeetingOpen(null)">＋ 회의 기록</button></div>
              <div class="tf-board">${meetingCards}</div>
              ${moreToggleBtn("meetings", meetingsAll.length, SAFETY_BOARD_LIMIT)}
            </div>
            <div class="dash-card">
              <div class="card-head"><h3>정기 안전점검</h3>
                <button class="btn btn--primary btn--sm" style="margin-left:auto" onclick="GARDEN.safetyCheckOpen(null)">＋ 점검 기록</button></div>
              <div class="chk-board">${checkCards}</div>
              ${moreToggleBtn("checks", checksAll.length, SAFETY_BOARD_LIMIT)}
            </div>
          </div>

          <div class="dash-card" style="margin-top:16px">
            <div class="card-head"><h3>사고 대응 이력</h3>
              <div class="seg" style="margin-left:auto">
                <button class="btn btn--sm" onclick="GARDEN.incidentCsv()">CSV 내보내기</button>
                <button class="btn btn--primary btn--sm" onclick="GARDEN.incidentOpen(null)">＋ 사고 등록</button>
              </div>
            </div>
            <div class="chk-board">${incidentCards}</div>
            ${moreToggleBtn("incidents", incidentsAll.length, SAFETY_BOARD_LIMIT)}
          </div>
        </section>`;
    },

    issues() {
      if (_issTab === "review" && !agCanReview()) _issTab = "open";
      agSyncDone();
      const list = issListHTML(); // 고른 이슈 기본값을 먼저 정함
      return `
        <section class="view ik">
          <div class="page-head">
            <div><p class="eyebrow">Crew · 식물 관리</p><h2>식물 이슈 관리</h2></div>
            <div class="ik-hacts">
              <span id="ikAg">${window.AGI ? AGI.chipHTML() : ""}</span>
              <a class="ag-chip ik-hbtn" href="${ISSUE_DRIVE_URL}" target="_blank" rel="noopener">🔗 드라이브</a>
              <button class="ag-chip ik-hbtn ik-hbtn--add" onclick="GARDEN.issueAddOpen()">＋ 이슈 등록</button>
            </div>
          </div>
          <div class="ik-top">
            <div class="ik-tabs" id="ikTabs">${issTabsHTML()}</div>
            <div class="ik-bf">${["전체", "A동", "B동", "공용부"].map((b) => `<button class="${_issB === b ? "is-on" : ""}" onclick="GARDEN.issueB('${b}')">${b}</button>`).join("")}</div>
            <input class="searchbox ik-search" placeholder="자리 · 이슈 · 담당자 검색" value="${esc(_issueQuery)}" oninput="GARDEN.issueSearch(this.value)"/>
          </div>
          ${_issTab === "report" && window.IRP ? `<div id="irp" data-b="${esc(_issB)}">${IRP.html(_issB)}</div>` : `<div class="ik-grid">
            <div class="ik-list" id="ikList">${list}</div>
            <div id="ikDetail">${issDetailHTML()}</div>
            <div id="ikInfo">${issInfoHTML()}</div>
          </div>`}
        </section>`;
    },

    training() {
      if (_booting && !getCrew().length) return trainingSkeleton();
      const year = eduCurYear();
      const crew = eduCrew();
      const recs = getTraining().filter((r) => String(r.year) === String(year));
      const doneOf = (name, key) => recs.find((r) => r.name === name && r.key === key) || null;
      const total = crew.length;

      const all = total * EDU_TRAININGS.length;
      const doneCnt = (c) => EDU_TRAININGS.filter((t) => doneOf(c.name, t.key)).length;
      const doneAll = crew.reduce((s, c) => s + doneCnt(c), 0);
      const fullN = crew.filter((c) => doneCnt(c) === EDU_TRAININGS.length).length;
      const leftN = crew.filter((c) => doneCnt(c) < EDU_TRAININGS.length).length;
      const dl = new Date(+year, 11, 31), today = new Date(_now.getFullYear(), _now.getMonth(), _now.getDate());
      const dday = Math.ceil((dl - today) / 864e5);
      const ddTxt = dday > 0 ? `D-${dday}` : dday === 0 ? "D-DAY" : "마감";

      // 크루 × 교육 체크 표 — 이수는 라임 체크, 미이수는 빈 점선 동그라미
      const heads = EDU_TRAININGS.map((t) => `<th>${t.label.replace("<br>", " ")}</th>`).join("");
      const body = total
        ? crew.map((c) => {
            const cells = EDU_TRAININGS.map((t) => {
              const r = doneOf(c.name, t.key);
              if (r) {
                const d = esc(r.date).slice(5).replace("-", "/").replace(/^0/, "").replace("/0", "/");
                return `<td><button class="ed-ok" onclick="GARDEN.trainingOpen('${esc(c.name)}','${t.key}')" title="이수일 ${esc(r.date)} · 눌러서 수정"><i>✓</i><small>${d}</small></button></td>`;
              }
              return `<td><button class="ed-no" onclick="GARDEN.trainingOpen('${esc(c.name)}','${t.key}')" title="${esc(t.full)} 이수 기록 추가" aria-label="${esc(c.name)} ${esc(t.full)} 이수 기록 추가">＋</button></td>`;
            }).join("");
            return `<tr>
              <td class="ed-name"><b>${esc(c.name)}</b>${c.role ? `<span>${esc(c.role)}</span>` : ""}</td>
              ${cells}
              <td class="ed-pr${doneCnt(c) === EDU_TRAININGS.length ? " is-full" : ""}">${doneCnt(c)}/${EDU_TRAININGS.length}</td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="${EDU_TRAININGS.length + 2}" class="edu-empty">등록된 크루가 없습니다 · 크루 로스터에서 먼저 등록하세요.</td></tr>`;

      const years = eduYears().slice(0, 3);
      const yearSeg = `<div class="rs-seg">${years.map((y) =>
        `<button class="${String(y) === String(year) ? "is-on" : ""}" onclick="GARDEN.trainingYear('${y}')">${y}년</button>`).join("")}</div>`;

      return `
        <section class="view">
          <div class="page-head">
            <div><p class="eyebrow">Crew · 교육</p><h2>크루 교육 관리</h2></div>
            <div class="seg">
              ${EDU_DRIVE_URL ? `<a class="btn btn--sm" href="${EDU_DRIVE_URL}" target="_blank" rel="noopener">🔗 이수증 확인</a>` : ""}
              ${(window.CONFIG && window.CONFIG.CREW_SIGN_URL) ? `<a class="btn btn--sm sf-quick" href="${window.CONFIG.CREW_SIGN_URL}" target="_blank" rel="noopener">✍️ 교육 서명 받기</a>` : ""}
              <button class="btn btn--primary btn--sm" onclick="GARDEN.trainingAddOpen()">＋ 이수 기록 추가</button>
            </div>
          </div>

          <div class="rs-sum">
            <div><span>${year}년 이수율</span><b>${all ? Math.round((doneAll / all) * 100) : 0}<small>%</small></b><em>${doneAll} / ${all}건</em></div>
            <div><span>4개 모두 이수</span><b>${fullN}<small>명</small></b><em>크루 ${total}명 중</em></div>
            <div><span>남은 이수</span><b>${all - doneAll}<small>건</small></b><em>${leftN}명 · 교육 ${EDU_TRAININGS.length}개</em></div>
            <div><span>${year}년 마감까지</span><b>${ddTxt}</b><em>${dday < 0 ? "지난 연도" : "12월 31일"}</em></div>
          </div>

          <div class="rs-tools">
            ${yearSeg}
            <span class="ed-hint">빈 동그라미를 누르면 이수 기록을 추가해요</span>
            <button class="btn btn--sm ed-csv" onclick="GARDEN.trainingCsv()">CSV 내보내기</button>
          </div>
          <div class="table-wrap">
            <table class="grid-table ed-table">
              <thead><tr><th>크루</th>${heads}<th>이수</th></tr></thead>
              <tbody>${body}</tbody>
            </table>
          </div>
        </section>`;
    },

    settlement() {
      const list = getSettle();
      const sel = _settlePlace; // "all" | 카카오 | 아지뜰 | 기타
      const sum = (arr) => arr.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      const grand = sum(list);
      const placeTotal = (p) => sum(list.filter((x) => x.place === p));
      const filtered = list.filter((x) => sel === "all" || x.place === sel);
      const total = sum(filtered);
      const pending = sum(filtered.filter((x) => x.status !== "정산완료"));
      const catChips = ["all"].concat(STL_PLACES).map((c) =>
        `<button class="iss-chip ${sel === c ? "is-on" : ""}" onclick="GARDEN.settlePlace('${c}')">${c === "all" ? "전체" : c}</button>`).join("");

      return `
        <section class="view stl">
          <div class="page-head">
            <div><p class="eyebrow">Operation</p><h2>운영 정산 관리</h2></div>
            <div class="seg">
              ${SETTLE_DRIVE_URL ? `<a class="btn btn--sm" href="${SETTLE_DRIVE_URL}" target="_blank" rel="noopener">🔗 명세서 폴더</a>` : ""}
              <button class="btn btn--sm" onclick="GARDEN.settleCsv()">CSV 내보내기</button>
              <button class="btn btn--primary btn--sm" onclick="GARDEN.settleAddOpen()">＋ 정산 등록</button>
            </div>
          </div>

          <div class="stl-bento">
            <div class="bento bento--total ${sel !== "all" ? "is-filtered" : ""}" onclick="GARDEN.settlePlace('all')" title="${sel !== "all" ? "전체 보기" : ""}">
              <span class="bento__lbl">${sel === "all" ? "총 집행 비용" : esc(sel) + " 집행 비용"}</span>
              <span class="bento__num">${won(total)}</span>
              <span class="bento__sub">${filtered.length}건${sel !== "all" ? ` · 전체 ${won(grand)}` : ""}</span>
            </div>
            ${STL_PLACES.map((p) => {
              const pt = placeTotal(p);
              const pct = grand ? Math.round((pt / grand) * 100) : 0;
              return `<div class="bento bento--place ${sel === p ? "is-on" : ""}" onclick="GARDEN.settlePlace('${sel === p ? "all" : p}')">
                <span class="bento__lbl">${esc(p)}</span>
                <span class="bento__num bento__num--sm">${won(pt)}</span>
                <span class="bento-bar"><span class="bento-bar__fill" style="width:${pct}%"></span></span>
              </div>`;
            }).join("")}
            <div class="bento bento--pending">
              <span class="bento__lbl">미정산${sel !== "all" ? " (" + esc(sel) + ")" : ""}</span>
              <span class="bento__num bento__num--sm">${won(pending)}</span>
            </div>
          </div>

          <div class="stl-toolbar">
            <div class="iss-chips">${catChips}</div>
            <input class="searchbox stl-search" placeholder="작업 내용 · 거래처 · 비고 검색" value="${esc(_settleQuery)}" oninput="GARDEN.settleSearch(this.value)"/>
          </div>

          <div class="stl-board">
            <table class="stl-table">
              <thead><tr>
                <th>작업일</th><th>장소</th><th>구분</th><th>작업 내용</th><th>거래처</th>
                <th class="stl-col-amt">비용</th><th>상태</th><th>명세서</th><th>사진</th>
              </tr></thead>
              <tbody>${settleRows()}</tbody>
            </table>
          </div>
        </section>`;
    },
  };

  const crumbMap = {
    dashboard: "MAIN / DASHBOARD",
    crew: "CREW / ROSTER",
    training: "CREW / TRAINING",
    settlement: "OPERATION / SETTLEMENT",
    issues: "CREW / PLANT ISSUES",
    plants: "CREW / PLANT CHECK",
    zones: "CREW / ZONE STATUS",
    floors: "CREW / FLOOR STATUS",
    safety: "CREW / SAFETY & HEALTH",
    schedule: "OPERATION / SCHEDULE",
    monthly: "OPERATION / MONTHLY REVIEW",
    sla: "OPERATION / SLA",
    report: "OPERATION / MONTHLY REPORT",
    swaps: "CREW / PLANT SWAPS",
    heat: "CREW / SAFETY / FEELS-LIKE TEMP",
    settings: "SYSTEM / SETTINGS",
    sales: "OPERATION / SALES",
  };

  /* ---------- router ---------- */
  function render(view) {
    view = views[view] ? view : "dashboard";
    app.innerHTML = views[view]();
    crumb.textContent = crumbMap[view] || "MAIN / DASHBOARD";
    document.querySelectorAll(".nav__item").forEach((n) =>
      n.classList.toggle("is-active", n.dataset.view === (view === "heat" ? "safety" : view)));
    // animate bars/donut after paint
    requestAnimationFrame(() => {
      document.querySelectorAll(".tbar__fill").forEach((b) => { b.style.width = b.dataset.pct + "%"; });
      document.querySelectorAll(".donut circle").forEach((c) => {
        const R = 70, C = 2 * Math.PI * R;
        c.setAttribute("stroke-dasharray", `${c.dataset.len} ${C}`);
      });
    });
    if (view === "zones" && window.ZONES) ZONES.mount();
    if (view === "sla" && window.SLA) SLA.mount();
    if (view === "floors") GARDEN.loadFloors();
    if (view === "issues" && window.AGI && AGI.on()) AGI.refresh();
    if (view === "safety") GARDEN.loadSafetyFiles();
    if (view === "dashboard") GARDEN.loadWeather();
    if (view === "swaps") swAfter();
    window.scrollTo(0, 0);
  }

  function currentView() { return (location.hash || "#dashboard").replace("#", ""); }
  window.addEventListener("hashchange", () => render(currentView()));

  /* ---------- weekBoard state (localStorage overlay) ---------- */
  const WB_KEY = "garden-weekboard";
  const WORK_DAYS = [
    { key: "mon", label: "월" }, { key: "tue", label: "화" }, { key: "wed", label: "수" },
    { key: "thu", label: "목" }, { key: "fri", label: "금" },
  ];
  const _now = new Date();
  let _calYM = { y: _now.getFullYear(), m: _now.getMonth() };
  let _skWeek = 0; // 업무 스케줄 칸반: 0 = 이번 주(주말이면 다음 주)
  const _pad = (n) => (n < 10 ? "0" : "") + n;
  const todayKey = () => ({ 1: "mon", 2: "tue", 3: "wed", 4: "thu", 5: "fri" }[_now.getDay()] || "");

  let _board = null;
  function normalizeBoard(b) {
    b = b || {};
    b.areas = (b.areas || []).map((a) => {
      const cells = {};
      WORK_DAYS.forEach((d) => { cells[d.key] = Array.isArray(a.cells && a.cells[d.key]) ? a.cells[d.key] : []; });
      return { name: a.name || "", color: a.color || "var(--accent)", cells };
    });
    b.days = WORK_DAYS.map((d) => ({ key: d.key, label: d.label }));
    b.exceptions = Array.isArray(b.exceptions) ? b.exceptions : [];
    if (b.month == null) b.month = "";
    if (b.note == null) b.note = "";
    return b;
  }
  function getBoard() {
    if (_board) return _board;
    try {
      const saved = localStorage.getItem(WB_KEY);
      if (saved) { _board = normalizeBoard(JSON.parse(saved)); return _board; }
    } catch (e) {}
    _board = normalizeBoard(JSON.parse(JSON.stringify(D.weekBoard || {})));
    return _board;
  }
  /* 2026년 대한민국 법정 공휴일(관공서의 공휴일에 관한 규정 · 대체공휴일 포함) */
  const HOLIDAYS = {
    "2026-01-01": "신정",
    "2026-02-16": "설날 연휴",
    "2026-02-17": "설날",
    "2026-02-18": "설날 연휴",
    "2026-03-01": "삼일절",
    "2026-03-02": "대체공휴일(삼일절)",
    "2026-05-05": "어린이날",
    "2026-05-24": "부처님오신날",
    "2026-05-25": "대체공휴일(부처님오신날)",
    "2026-06-06": "현충일",
    "2026-08-15": "광복절",
    "2026-08-17": "대체공휴일(광복절)",
    "2026-09-24": "추석 연휴",
    "2026-09-25": "추석",
    "2026-09-26": "추석 연휴",
    "2026-09-28": "대체공휴일(추석)",
    "2026-10-03": "개천절",
    "2026-10-05": "대체공휴일(개천절)",
    "2026-10-09": "한글날",
    "2026-12-25": "성탄절",
  };

  /* 동적 월간 달력 (변동사항 있는 날만 점 표시) */
  function calendarCard(b) {
    const y = _calYM.y, m = _calYM.m;
    const startDow = new Date(y, m, 1).getDay(); // 일=0 (일요일 시작)
    const dim = new Date(y, m + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startDow; i++) cells.push(null);
    for (let d = 1; d <= dim; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);

    const exMap = {};
    (b.exceptions || []).forEach((e) => { exMap[e.date] = e.label; });
    const isThisMonth = (y === _now.getFullYear() && m === _now.getMonth());

    let grid = "";
    for (let i = 0; i < cells.length; i += 7) {
      const week = cells.slice(i, i + 7).map((d, ci) => {
        if (d == null) return `<span class="mc__d mc__d--pad"></span>`;
        const ds = `${y}-${_pad(m + 1)}-${_pad(d)}`;
        const isToday = isThisMonth && d === _now.getDate();
        const wknd = ci === 0 || ci === 6;
        const ex = exMap[ds];
        const hol = HOLIDAYS[ds];
        const tip = [hol, ex].filter(Boolean).join(" · ") || "변동사항 추가";
        return `<button class="mc__d ${isToday ? "is-today" : ""} ${wknd ? "is-wknd" : ""} ${hol ? "is-holiday" : ""} ${ex ? "has-ex" : ""}"
          title="${esc(tip)}" onclick="GARDEN.wbException('${ds}')">${d}${ex ? '<i class="mc__dot"></i>' : ""}</button>`;
      }).join("");
      grid += `<div class="mc__row">${week}</div>`;
    }

    const wd = ["일", "월", "화", "수", "목", "금", "토"].map((w, i) =>
      `<span class="${i === 0 || i === 6 ? "is-wknd" : ""}">${w}</span>`).join("");

    // 변동사항 목록은 현재 달력에 표시 중인 달(y-m)의 항목만 노출
    const ym = `${y}-${_pad(m + 1)}`;
    // 이번 달 공휴일 목록
    const holList = Object.keys(HOLIDAYS).filter((ds) => ds.indexOf(ym) === 0).sort();
    const holHtml = holList.length
      ? `<div class="mc__hol">` + holList.map((ds) =>
          `<span class="mc__holrow"><b>${ds.slice(5).replace("-", "/")}</b><span>${esc(HOLIDAYS[ds])}</span></span>`).join("") + `</div>`
      : "";
    const exList = (b.exceptions || []).filter((e) => e.date.indexOf(ym) === 0).slice().sort((a, c) => a.date.localeCompare(c.date));
    const exHtml = exList.length
      ? `<div class="mc__ex">` + exList.map((e) =>
          `<button class="mc__exrow" onclick="GARDEN.wbException('${e.date}')" title="수정 / 삭제">
            <i class="mc__exdot"></i><b>${e.date.slice(5).replace("-", "/")}</b><span>${esc(e.label)}</span>
          </button>`).join("") + `</div>`
      : `<p class="mc__hint">이번 달 변동사항이 없습니다.<br>날짜를 눌러 연휴·변경을 추가하세요.</p>`;

    return `
      <div class="mcal">
        <div class="mcal__head">
          <button class="mcal__nav" onclick="GARDEN.wbMonth(-1)" title="이전 달">‹</button>
          <span class="mcal__title">${y}년 ${m + 1}월</span>
          <button class="mcal__nav" onclick="GARDEN.wbMonth(1)" title="다음 달">›</button>
        </div>
        <div class="mc__wd">${wd}</div>
        <div class="mc__grid">${grid}</div>
        <div class="mcal__foot">
          <span class="mcal__legend"><i class="mc__dot mc__dot--legend"></i> 변동사항</span>
          <span class="mcal__legend"><i class="mc__hol--legend"></i> 공휴일</span>
        </div>
        ${holHtml}
        ${exHtml}
      </div>`;
  }

  function saveBoard() {
    try { localStorage.setItem(WB_KEY, JSON.stringify(_board)); } catch (e) {}
    pushBoardRemote();
  }
  function reBoard() { app.innerHTML = views.schedule(); }

  /* 비밀번호 확인 공통 헬퍼 */
  function checkPassword(pw, message) {
    if (!pw) return true;
    const input = window.prompt(message || "비밀번호를 입력하세요:");
    if (input === null) return false;
    if (input.trim() !== pw) { toast("비밀번호가 올바르지 않습니다", true); return false; }
    return true;
  }
  // 세션 통합 관리자 인증 — 한 번 확인하면 새로고침 전까지 유지
  let _adminOK = false;
  function ensureAdmin() {
    if (_adminOK || isAdminRole()) return true;
    const pw = String((window.CONFIG && (window.CONFIG.ADMIN_PASSWORD || window.CONFIG.RESET_PASSWORD)) || "").trim();
    if (!pw) { _adminOK = true; return true; }
    const input = window.prompt("관리자 확인 — 비밀번호를 입력하세요 (4자리)");
    if (input === null) return false;
    if (input.trim() !== pw) { toast("비밀번호가 올바르지 않습니다", true); return false; }
    _adminOK = true;
    return true;
  }
  function checkResetPw() { return ensureAdmin(); }
  function checkCrewPw() { return ensureAdmin(); }
  function checkSafetyPw() { return ensureAdmin(); }

  /* 시트 쓰기 (no-cors, debounce) */
  let _pushT = null;
  function pushBoardRemote() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url || !(window.CONFIG && window.CONFIG.WRITE_BACK) || !_board) return;
    clearTimeout(_pushT);
    _pushT = setTimeout(() => {
      toast("시트에 저장 중…");
      fetch(url, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ type: "weekBoard", data: _board }),
      })
        .then(() => toast("시트에 저장됨 ✓"))
        .catch((e) => { console.warn("[GARDEN] 시트 저장 실패:", e); toast("저장 실패 — 로컬만 저장됨", true); });
    }, 700);
  }

  /* 토스트 */
  let _toastEl = null, _toastT = null;
  function toast(msg, err) {
    if (!_toastEl) {
      _toastEl = document.createElement("div");
      _toastEl.className = "toast";
      document.body.appendChild(_toastEl);
    }
    _toastEl.textContent = msg;
    if (!err && /✓/.test(msg) && !/삭제/.test(msg)) { // 저장, 완료 : 새싹이 톡 올라와요
      _toastEl.insertAdjacentHTML("afterbegin", `<svg class="toast__sp" viewBox="0 0 24 24" aria-hidden="true"><path class="st" d="M12 22V12" stroke="#3f6b3a" stroke-width="2.4" stroke-linecap="round" fill="none"/><path class="sl sl1" d="M12 13C12 8 8 5 3 5c0 5 3 8 9 8Z" fill="#8fc96e" stroke="#2f5a2c" stroke-width="1.5" stroke-linejoin="round"/><path class="sl sr" d="M12 11c0-4 3-7 8-7 0 4-2.5 7-8 7Z" fill="#b5dd96" stroke="#2f5a2c" stroke-width="1.5" stroke-linejoin="round"/></svg>`);
    }
    _toastEl.classList.toggle("toast--err", !!err);
    _toastEl.classList.add("is-on");
    clearTimeout(_toastT);
    _toastT = setTimeout(() => _toastEl.classList.remove("is-on"), 2000);
  }

  /* ---------- crew filter + board editing ---------- */
  const GARDEN = {
    lock() {
      try { localStorage.removeItem("garden-entry-ok"); localStorage.removeItem("garden-entry-who"); localStorage.removeItem(ROLE_KEY); } catch (e) {}
      location.reload();
    },
    crewSeg(k) { _crewSeg = k; render("crew"); },
    filterCrew(q) {
      q = q.trim().toLowerCase();
      document.querySelectorAll("#crewBody [data-q], #crewOutBody [data-q]").forEach((el) => {
        el.style.display = el.getAttribute("data-q").includes(q) ? "" : "none";
      });
    },
    /* --- 크루 팝업 (2안 매거진 스프레드) --- */
    crewPop(i) {
      this.crewPopClose();
      document.body.insertAdjacentHTML("beforeend", crewPopHTML(i));
      document.addEventListener("keydown", cpKey);
      const x = document.querySelector("#crewPop .cp-x"); if (x) x.focus({ preventScroll: true });
    },
    crewPopClose() {
      const m = document.getElementById("crewPop"); if (m) m.remove();
      document.removeEventListener("keydown", cpKey);
    },
    crewPopEdit(i) { this.crewPopClose(); this.crewOpen(i); },
    crewTrait(el) {
      const cr = getCrew(); const i = +el.dataset.i, k = el.dataset.k;
      if (!cr[i] || !k) return;
      const val = el.textContent.trim();
      if (val === (cr[i][k] || "")) { el.textContent = val; return; }
      if (!ensureAdmin()) { el.textContent = cr[i][k] || ""; return; }
      cr[i][k] = val; el.textContent = val;
      saveCrew(); toast("크루 특징 저장됨 ✓");
    },

    /* --- 오늘의 날씨 (분당구 · 1시간 캐시, 매일 자동 갱신) --- */
    async loadWeather() {
      if (!document.getElementById("wxWidget")) return;
      const cached = wxCache();
      if (cached && cached.cur) wxFill(cached.cur, true);
      const fresh = cached && (Date.now() - cached.ts < 60 * 60 * 1000);
      if (fresh) { wxFill(cached.cur); return; }
      try {
        const rec = await wxFetch();
        wxFill(rec.cur);
      } catch (e) {
        console.warn("[GARDEN] 날씨 로드 실패:", e);
        if (!cached) {
          const el = document.querySelector("#wxBody .wxw__feel");
          const ic = document.querySelector("#wxBody .wxw__ico");
          if (el) el.textContent = "날씨 정보 없음";
          if (ic) ic.textContent = "🌡️";
        }
      }
    },

    /* --- 공지사항 (제이미 전용 · 이력 누적) --- */
    role() { return currentRole(); },
    noticeOpen(i) {
      _ntEdit = i == null ? null : i;
      const m = document.getElementById("noticeModal");
      if (m) { reNoticeModal(); return; }
      document.body.insertAdjacentHTML("beforeend", noticeModal());
      const f = document.getElementById(noticeUnlocked() ? "nt_text" : "nt_pw"); if (f) f.focus();
    },
    noticeClose() { const m = document.getElementById("noticeModal"); if (m) m.remove(); _ntEdit = null; },
    noticeUnlock() {
      const el = document.getElementById("nt_pw"), err = document.getElementById("nt_err");
      if ((el && el.value.trim()) !== noticePw()) {
        if (err) err.textContent = "비밀번호가 맞지 않아요.";
        if (el) { el.value = ""; el.focus(); }
        return;
      }
      _noticeOK = true; reNoticeModal();
    },
    noticeEdit(i) { _ntEdit = i; reNoticeModal(); },
    noticeSave() {
      if (!noticeUnlocked()) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const text = v("nt_text");
      if (!text) { const n = document.getElementById("nt_text"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const list = getNotices();
      const prev = _ntEdit != null ? list[_ntEdit] : null;
      const rec = { date: v("nt_date") || isoToday(), text, author: (prev && prev.author) || "제이미" };
      if (prev) list[_ntEdit] = rec;
      else list.unshift(rec);
      // 날짜가 최신인 공지가 맨 위(대시보드에 보이는 공지)
      list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      _noticeEditAt = Date.now();
      saveNotices();
      _ntEdit = null; reNoticeModal(); reDash();
      toast(prev ? "공지사항을 고쳤어요 ✓" : "공지사항을 등록했어요 ✓");
    },
    noticeDelete(i) {
      if (!noticeUnlocked()) return;
      const list = getNotices(); if (!list[i]) return;
      if (!window.confirm("이 공지사항을 삭제할까요? 되돌릴 수 없어요.")) return;
      list.splice(i, 1);
      _noticeEditAt = Date.now();
      saveNotices();
      _ntEdit = null; reNoticeModal(); reDash(); toast("공지사항을 삭제했어요 ✓");
    },

    /* --- 항목 편집 --- */
    wbEdit(elm) {
      const b = getBoard();
      const ai = +elm.dataset.a, day = elm.dataset.day, i = +elm.dataset.i;
      const val = elm.textContent.trim();
      if (!b.areas[ai]) return;
      if (val === "") { b.areas[ai].cells[day].splice(i, 1); saveBoard(); reBoard(); return; }
      b.areas[ai].cells[day][i] = val; saveBoard();
    },
    wbDel(ai, day, i) {
      if (!ensureAdmin()) return;
      const b = getBoard();
      b.areas[ai].cells[day].splice(i, 1); saveBoard(); reBoard();
    },
    wbAdd(ai, day) {
      const b = getBoard();
      (b.areas[ai].cells[day] = b.areas[ai].cells[day] || []).push("");
      saveBoard(); reBoard();
      // 새 항목에 포커스
      const spans = document.querySelectorAll(`.wbitem__t[data-a="${ai}"][data-day="${day}"]`);
      const last = spans[spans.length - 1];
      if (last) { last.focus(); }
    },
    wbArea(elm) {
      const b = getBoard();
      const ai = +elm.dataset.a;
      if (b.areas[ai]) { b.areas[ai].name = elm.textContent.trim(); saveBoard(); }
    },
    wbDelArea(ai) {
      if (!ensureAdmin()) return;
      const b = getBoard();
      if (b.areas.length <= 1) return;
      b.areas.splice(ai, 1); saveBoard(); reBoard();
    },
    wbAddArea() {
      const b = getBoard();
      const palette = ["var(--accent)", "var(--blue)", "var(--violet)", "var(--amber)", "var(--green)"];
      const cells = {}; b.days.forEach((d) => (cells[d.key] = []));
      b.areas.push({ name: "새 영역", color: palette[b.areas.length % palette.length], cells });
      saveBoard(); reBoard();
    },
    wbNote(elm) {
      const b = getBoard();
      b.note = elm.textContent.trim(); saveBoard();
    },
    wbReset() {
      if (!checkResetPw()) return;
      try { localStorage.removeItem(WB_KEY); } catch (e) {}
      _board = null; reBoard(); toast("기본값으로 초기화됨");
    },
    wbKey(ev, elm) {
      if (ev.key === "Enter") { ev.preventDefault(); elm.blur(); }
    },

    /* --- 칸반 주 이동 · 변동사항 추가 --- */
    skWeek(d) { _skWeek = d === 0 ? 0 : _skWeek + d; reBoard(); },
    skAddEx() {
      const t = new Date();
      const v = window.prompt("변동사항 날짜 (예: 11/20 또는 2026-11-20)", `${t.getMonth() + 1}/${t.getDate()}`);
      if (v === null) return;
      const s = v.trim(); let y = t.getFullYear(), m, d;
      let mm = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
      if (mm) { y = +mm[1]; m = +mm[2]; d = +mm[3]; }
      else { mm = s.match(/^(\d{1,2})[-./](\d{1,2})$/); if (mm) { m = +mm[1]; d = +mm[2]; } }
      if (!m || !d || m > 12 || d > 31) { toast("날짜를 11/20 처럼 적어 주세요", true); return; }
      this.wbException(`${y}-${_pad(m)}-${_pad(d)}`);
    },

    /* --- 달력 월 이동 --- */
    wbMonth(delta) {
      let m = _calYM.m + delta, y = _calYM.y;
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }
      _calYM = { y, m };
      reBoard();
    },

    /* --- 변동사항 추가/수정/삭제 --- */
    /* --- 크루 로스터 --- */
    crewAddOpen() {
      if (document.getElementById("crewModal")) return;
      document.body.insertAdjacentHTML("beforeend", crewModal());
      const n = document.getElementById("cf_name"); if (n) n.focus();
    },
    crewAddClose() { const m = document.getElementById("crewModal"); if (m) m.remove(); },

    /* --- 크루 정보 보기 · 수정 · 삭제 --- */
    crewOpen(i) {
      if (document.getElementById("crewDetailModal")) return;
      document.body.insertAdjacentHTML("beforeend", crewDetailModal(i));
    },
    crewDetailClose() { const m = document.getElementById("crewDetailModal"); if (m) m.remove(); },
    crewDetailStatusChange(sel) {
      const fld = document.getElementById("cd_left_fld");
      if (fld) fld.style.display = sel.value === "out" ? "" : "none";
    },
    crewDetailSave(i) {
      const cr = getCrew(); if (!cr[i]) return;
      if (!checkCrewPw()) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const name = v("cd_name");
      if (!name) { const n = document.getElementById("cd_name"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const status = v("cd_status") || "active";
      cr[i] = normalizeCrew([{
        name, store: v("cd_store"), role: v("cd_role"), since: v("cd_since"),
        status, disability: v("cd_dis"), tags: v("cd_tags"),
        left: status === "out" ? v("cd_left") : "", memo: v("cd_memo"),
        good: cr[i].good, talk: cr[i].talk, spot: cr[i].spot,
      }])[0];
      saveCrew(); this.crewDetailClose(); reCrew(); toast("크루 정보 저장됨 ✓");
    },
    crewDetailDelete(i) {
      const cr = getCrew(); if (!cr[i]) return;
      if (!checkCrewPw()) return;
      if (!window.confirm(`${cr[i].name}님을 명단에서 삭제할까요? 되돌릴 수 없습니다.`)) return;
      cr.splice(i, 1); saveCrew(); this.crewDetailClose(); reCrew(); toast("크루 삭제됨 ✓");
    },
    crewAddSubmit() {
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const name = v("cf_name");
      if (!name) { const n = document.getElementById("cf_name"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const cr = getCrew();
      cr.push(normalizeCrew([{
        name, store: v("cf_store"), role: v("cf_role"), since: v("cf_since"),
        status: v("cf_status") || "active", disability: v("cf_dis"), tags: v("cf_tags"), memo: v("cf_memo"),
      }])[0]);
      saveCrew(); this.crewAddClose(); reCrew(); toast("크루 등록됨 ✓");
    },

    /* --- 각층 현황 --- */
    loadFloors(force) {
      const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
      const body = document.getElementById("floorsBody");
      if (!url) { if (body) body.innerHTML = floorsEmpty("API가 연결되지 않았습니다. js/config.js의 API_URL을 확인하세요."); return; }
      // 메모리 캐시 즉시 표시 (수동 새로고침이 아니면)
      if (_floorsCache && !force) { if (body) body.innerHTML = floorsRender(_floorsCache); return; }
      // 로컬 캐시가 있으면 즉시 표시 후 백그라운드 갱신 (stale-while-revalidate)
      if (!force && !_floorsCache) {
        const cached = readFloorsCache();
        if (cached) _floorsCache = cached;
      }
      if (_floorsCache) { if (body) body.innerHTML = floorsRender(_floorsCache); }
      else if (body) body.innerHTML = floorsSkeleton();
      // 백그라운드(또는 최초) 갱신 — 수동 새로고침 시 서버 캐시 우회
      fetch(url + "?action=floors&cb=" + Date.now() + (force ? "&refresh=1" : ""))
        .then((r) => r.json())
        .then((j) => {
          _floorsCache = j.floors || [];
          writeFloorsCache(_floorsCache);
          const b = document.getElementById("floorsBody"); if (b) b.innerHTML = floorsRender(_floorsCache);
        })
        .catch((e) => {
          console.warn("[GARDEN] 각층 현황 로드 실패:", e);
          const b = document.getElementById("floorsBody");
          if (b && !_floorsCache) b.innerHTML = floorsEmpty("불러오기에 실패했습니다. 새로고침을 눌러주세요.");
        });
    },
    flOpen(fi, pi) { _lb = { fi, pi }; flShow(); },
    flNav(d) { const ph = flPhotos(_lb.fi); if (!ph.length) return; _lb.pi = (_lb.pi + d + ph.length) % ph.length; flShow(); },
    flClose() { const el = document.getElementById("lightbox"); if (el) el.remove(); document.removeEventListener("keydown", flKey); },
    flDelete() {
      const floor = _floorsCache && _floorsCache[_lb.fi];
      const ph = flPhotos(_lb.fi);
      const p = ph[_lb.pi];
      if (!floor || !p) return;
      if (!ensureAdmin()) return;
      if (!window.confirm(`이 사진을 삭제할까요?\n구글 드라이브 휴지통으로 이동됩니다 (복구 가능).`)) return;
      // 드라이브 삭제 요청 (no-cors, fire-and-forget) — 서버에서 휴지통 이동 + 캐시 초기화
      const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
      if (url) {
        fetch(url, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ type: "deletePhoto", id: p.id }) })
          .catch((e) => console.warn("[GARDEN] 사진 삭제 실패:", e));
      }
      // 화면에서 즉시 제거 (낙관적) + 캐시 갱신
      ph.splice(_lb.pi, 1);
      floor.count = ph.length;
      writeFloorsCache(_floorsCache);
      const b = document.getElementById("floorsBody"); if (b) b.innerHTML = floorsRender(_floorsCache);
      if (!ph.length) { this.flClose(); }
      else { _lb.pi = _lb.pi % ph.length; flShow(); }
      toast("사진 삭제됨 · 휴지통으로 이동");
    },

    /* --- 산업안전보건 --- */
    loadSafetyFiles(force) {
      const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
      const mBody = document.getElementById("safetyManualBody");
      if (!url) {
        if (mBody) mBody.innerHTML = `<p class="muted">API가 연결되지 않았습니다. js/config.js의 API_URL을 확인하세요.</p>`;
        return;
      }
      if (_safetyCache && !force) {
        if (mBody) mBody.innerHTML = safetyManualBody(_safetyCache.manual, _safetyCache.folderUrl);
        return;
      }
      if (mBody) mBody.innerHTML = safetySkeleton();
      fetch(url + "?action=safety&cb=" + Date.now())
        .then((r) => r.json())
        .then((j) => {
          _safetyCache = { manual: j.manual || [], folderUrl: j.folderUrl || "" };
          const mb = document.getElementById("safetyManualBody"); if (mb) mb.innerHTML = safetyManualBody(_safetyCache.manual, _safetyCache.folderUrl);
          // CONFIG 명시값이 없으면 GAS가 준 folderUrl 로 헤더 "바로가기" 버튼 갱신
          const cfgFolder = (window.CONFIG && window.CONFIG.SAFETY_FOLDER_URL) || "";
          const fBtn = document.getElementById("safetyFolderBtn");
          if (fBtn && !cfgFolder) {
            const fu = _safetyCache.folderUrl;
            if (fu) { fBtn.href = fu; fBtn.style.display = ""; }
            else { fBtn.style.display = "none"; }
          }
        })
        .catch((e) => {
          console.warn("[GARDEN] 산업안전보건 자료 로드 실패:", e);
          const mb = document.getElementById("safetyManualBody"); if (mb) mb.innerHTML = `<p class="muted">불러오기에 실패했습니다. 새로고침을 눌러주세요.</p>`;
        });
    },
    safetyToggle(key) {
      _safetyExpand[key] = !_safetyExpand[key];
      if (key === "manual") {
        const mb = document.getElementById("safetyManualBody");
        if (mb && _safetyCache) mb.innerHTML = safetyManualBody(_safetyCache.manual, _safetyCache.folderUrl);
      } else {
        reSafety();
      }
    },
    safetyMeetingOpen(i) {
      if (document.getElementById("safetyMeetingModal")) return;
      document.body.insertAdjacentHTML("beforeend", safetyMeetingModal(i));
    },
    safetyMeetingClose() { const m = document.getElementById("safetyMeetingModal"); if (m) m.remove(); },
    safetyMeetingSave(i) {
      if (!checkSafetyPw()) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const date = v("sm_date");
      if (!date) { const n = document.getElementById("sm_date"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const rec = { date, org: v("sm_org"), title: v("sm_title"), attendees: v("sm_attendees"), link: v("sm_link") };
      const list = getSafetyMeetings();
      if (i == null) list.push(rec); else if (list[i]) list[i] = rec; else return;
      saveSafetyMeetings(); this.safetyMeetingClose(); reSafety(); toast("회의 기록 저장됨 ✓");
    },
    safetyMeetingDelete(i) {
      if (!checkSafetyPw()) return;
      const list = getSafetyMeetings(); if (!list[i]) return;
      if (!window.confirm("이 회의 기록을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveSafetyMeetings(); this.safetyMeetingClose(); reSafety(); toast("회의 기록 삭제됨 ✓");
    },
    safetyMeetingQuickDelete(i) {
      if (!checkSafetyPw()) return;
      const list = getSafetyMeetings(); if (!list[i]) return;
      if (!window.confirm("이 회의 기록을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveSafetyMeetings(); reSafety(); toast("회의 기록 삭제됨 ✓");
    },

    safetyCheckOpen(i) {
      if (document.getElementById("safetyCheckModal")) return;
      document.body.insertAdjacentHTML("beforeend", safetyCheckModal(i));
    },
    safetyCheckClose() { const m = document.getElementById("safetyCheckModal"); if (m) m.remove(); },
    safetyCheckSave(i) {
      if (!checkSafetyPw()) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const title = v("chk_title");
      if (!title) { const n = document.getElementById("chk_title"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const rec = {
        title, date: v("chk_date"), org: v("chk_org"), result: v("chk_result"),
        action: v("chk_action"), sentDate: v("chk_sent"), driveUrl: v("chk_drive"), done: v("chk_done") === "1",
      };
      const list = getSafetyChecks();
      if (i == null) list.push(rec); else if (list[i]) list[i] = rec; else return;
      saveSafetyChecks(); this.safetyCheckClose(); reSafety(); toast("점검 기록 저장됨 ✓");
    },
    safetyCheckDelete(i) {
      if (!checkSafetyPw()) return;
      const list = getSafetyChecks(); if (!list[i]) return;
      if (!window.confirm("이 점검 기록을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveSafetyChecks(); this.safetyCheckClose(); reSafety(); toast("점검 기록 삭제됨 ✓");
    },
    safetyCheckQuickDelete(i) {
      if (!checkSafetyPw()) return;
      const list = getSafetyChecks(); if (!list[i]) return;
      if (!window.confirm("이 점검 기록을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveSafetyChecks(); reSafety(); toast("점검 기록 삭제됨 ✓");
    },

    /* --- 사고 대응 이력 --- */
    incidentOpen(i) {
      if (document.getElementById("incidentModal")) return;
      document.body.insertAdjacentHTML("beforeend", incidentModal(i));
      const n = document.getElementById("sic_date"); if (n && i == null) n.focus();
    },
    incidentClose() { const m = document.getElementById("incidentModal"); if (m) m.remove(); },
    incidentSave(i) {
      if (!checkSafetyPw()) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const date = v("sic_date");
      if (!date) { const n = document.getElementById("sic_date"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const content = v("sic_content");
      if (!content) { const n = document.getElementById("sic_content"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const rec = {
        date, type: v("sic_type") || "안전사고", place: v("sic_place"), status: v("sic_status") || "접수",
        resolvedDate: v("sic_resolved"), content, action: v("sic_action"), memo: v("sic_memo"),
      };
      const list = getIncidents();
      if (i == null) list.unshift(rec); else if (list[i]) list[i] = rec; else return;
      saveIncidents(); this.incidentClose(); reSafety(); toast("사고 이력 저장됨 ✓");
    },
    incidentDelete(i) {
      if (!checkSafetyPw()) return;
      const list = getIncidents(); if (!list[i]) return;
      if (!window.confirm("이 사고 이력을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveIncidents(); this.incidentClose(); reSafety(); toast("사고 이력 삭제됨 ✓");
    },
    incidentQuickDelete(i) {
      if (!checkSafetyPw()) return;
      const list = getIncidents(); if (!list[i]) return;
      if (!window.confirm("이 사고 이력을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveIncidents(); reSafety(); toast("사고 이력 삭제됨 ✓");
    },
    incidentCsv() {
      const list = getIncidents();
      const head = ["발생일", "사고유형", "발생장소", "처리상태", "해결일", "사고내용", "조치내용", "비고"];
      const rows = list.map((x) => [x.date, x.type, x.place, x.status, x.resolvedDate, x.content, x.action, x.memo]);
      const csv = [head].concat(rows).map((r) => r.map((c) => `"${String(c == null ? "" : c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `사고대응이력_${issueTodayStr()}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("CSV 내보내기 완료 ✓");
    },

    /* --- 식물 상태 점검 --- */
    plantTab(t) {
      if (t === "input" && !_plantAdmin) { this.plantAdminOpen(); return; }
      _plantTab = t; rePlants();
    },
    plantRound(r) { _plantRound = r; rePlants(); },
    plantGrade(z, r, g) {
      if (!_plantAdmin) { toast("관리자만 점검 입력이 가능합니다", true); return; }
      const p = getPlants();
      p.grades[z] = p.grades[z] || {};
      if (g === "") delete p.grades[z][r]; else p.grades[z][r] = g;
      savePlants(); toast("점검 저장됨 ✓"); rePlants();
    },
    plantIssue(z, r, v) {
      if (!_plantAdmin) { toast("관리자만 입력이 가능합니다", true); return; }
      const p = getPlants();
      p.issues[z] = p.issues[z] || {};
      if (String(v).trim() === "") delete p.issues[z][r]; else p.issues[z][r] = String(v).trim();
      savePlants(); toast("이슈 저장됨 ✓");
    },
    plantReset() {
      if (!_plantAdmin) { toast("관리자만 초기화할 수 있습니다", true); return; }
      if (!checkResetPw()) return;
      try { localStorage.removeItem(PL_KEY); } catch (e) {}
      _plants = null; rePlants(); toast("기본값으로 초기화됨");
    },

    /* --- 식물 점검 관리자 모드 --- */
    plantAdminOpen() {
      if (document.getElementById("plantAdminModal")) return;
      document.body.insertAdjacentHTML("beforeend", plantAdminModal());
      const n = document.getElementById("plant_pw"); if (n) n.focus();
    },
    plantAdminClose() { const m = document.getElementById("plantAdminModal"); if (m) m.remove(); },
    plantAdminSubmit() {
      const el = document.getElementById("plant_pw");
      const pw = el ? el.value.trim() : "";
      const target = String((window.CONFIG && window.CONFIG.PLANT_PASSWORD) || (window.CONFIG && window.CONFIG.RESET_PASSWORD) || "1234").trim();
      if (target && pw !== target) { toast("비밀번호가 올바르지 않습니다", true); if (el) { el.value = ""; el.focus(); } return; }
      _plantAdmin = true; _adminOK = true; _plantTab = "input"; this.plantAdminClose(); rePlants(); toast("관리자 모드 ✓");
    },
    plantAdminExit() { _plantAdmin = false; _plantTab = "matrix"; rePlants(); toast("관리자 모드 해제"); },
    plantZoneDelete(z) {
      if (!_plantAdmin) { toast("관리자만 구역을 삭제할 수 있습니다", true); return; }
      if (!window.confirm(`'${z}' 구역을 점검 목록에서 삭제할까요?\n해당 구역의 등급·이슈 기록도 함께 삭제됩니다.`)) return;
      const p = getPlants();
      p.removed = p.removed || [];
      p.added = (p.added || []).filter((a) => a.zone !== z); // 추가했던 구역이면 추가 목록에서 제거
      if (p.removed.indexOf(z) < 0) p.removed.push(z);
      delete p.grades[z]; delete p.issues[z];
      savePlants(); rePlants(); toast(`'${z}' 삭제됨 ✓`);
    },
    plantZoneAdd(area) {
      if (!_plantAdmin) { toast("관리자만 구역을 추가할 수 있습니다", true); return; }
      const input = window.prompt(`'${area}'에 추가할 관리 구역 이름을 입력하세요.\n(예: 일반오피스 2A)`, "");
      if (input === null) return;
      const zone = input.trim();
      if (!zone) return;
      const p = getPlants();
      p.removed = (p.removed || []).filter((z) => z !== zone); // 삭제됐던 동명 구역이면 복원
      p.added = p.added || [];
      const inConfig = (D.plantZones || []).some((g) => g.zones.indexOf(zone) >= 0);
      const inAdded = p.added.some((a) => a.zone === zone);
      if (!inConfig && !inAdded) p.added.push({ area, zone });
      savePlants(); rePlants(); toast(`'${zone}' 추가됨 ✓`);
    },

    /* --- 식물 이슈 관리 --- */
    issueTab(k) { _issTab = k; _issSel = null; reIssues(); },
    // 가드너 앱 이슈를 새로 받았을 때(식물 이슈 화면에 있을 때만 다시 그림)
    issueRefresh() {
      if (currentView() !== "issues") return;
      const t = document.getElementById("ikTabs"), c = document.getElementById("ikAg");
      if (t) t.innerHTML = issTabsHTML();
      if (c && window.AGI) c.innerHTML = AGI.chipHTML();
      if ((_issTab === "ag" || _issTab === "review") && !(window.AGI && AGI.on())) { _issTab = "open"; reIssues(); return; }
      agSyncDone();
      reIssBody();
    },
    issueB(b) { _issB = b; _issSel = null; reIssues(); },
    agReviewSave(id) {
      if (!agCanReview()) return;
      const e = agPending().find((y) => y.raw.id === id); if (!e) return;
      const x = e.raw, v = (k) => { const el = document.getElementById(k); return el ? el.value.trim() : ""; };
      const detail = v("rv_detail");
      if (!detail) { const d = document.getElementById("rv_detail"); if (d) { d.focus(); d.style.borderColor = "var(--red)"; } return; }
      const day = e.date, done = !!x.done_at;
      getIssues().push({
        date: day, building: v("rv_b") || e.b, location: v("rv_loc"), category: v("rv_cat") || "병해충",
        detail, species: v("rv_sp"), urgency: v("rv_urg") || "일반", status: done ? "완료" : "접수",
        assignee: v("rv_who"), source: v("rv_src") || "LKG", action: x.done_note || "",
        photoUrl: `${AGI.appUrl().replace(/\/?$/, "/")}?issue=${x.id}&day=${day}`, recur: false,
        doneAt: done ? String(x.done_at).slice(0, 10) : "",
        memo: `가드너 앱 현장 기록${x.created_name ? " (올린 사람 " + x.created_name + ")" : ""}`,
      });
      saveIssues(); _issSel = null; reIssues(); toast("확인했어요. 식물 이슈에 올라갔어요 ✓");
    },
    agReviewSkip(id) {
      if (!agCanReview()) return;
      if (!window.confirm("이 현장 이슈는 식물 이슈에 기록하지 않을까요?\n(이 기기에서 검토 대기 목록에서만 빠져요)")) return;
      const s = agSkips(); if (s.indexOf(id) < 0) s.push(id); agSkipSet(s);
      _issSel = null; reIssues(); toast("검토 대기에서 뺐어요");
    },
    issueSel(k) {
      _issSel = k; reIssBody();
      const d = document.getElementById("ikDetail");
      if (d && window.innerWidth <= 900) d.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    issueSearch(v) {
      _issueQuery = String(v).trim().toLowerCase();
      _issSel = null; reIssBody();
    },
    issueAddOpen() {
      if (document.getElementById("issueFormModal")) return;
      document.body.insertAdjacentHTML("beforeend", issueFormModal(null));
      const n = document.getElementById("if_date"); if (n) n.focus();
    },
    issueEdit(i) {
      this.issueDetailClose();
      if (document.getElementById("issueFormModal")) return;
      document.body.insertAdjacentHTML("beforeend", issueFormModal(i));
    },
    issueClose() { const m = document.getElementById("issueFormModal"); if (m) m.remove(); },
    issueSave(i) {
      if (i != null && !ensureAdmin()) return; // 기존 이슈 수정은 관리자 확인
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const date = v("if_date");
      if (!date) { const n = document.getElementById("if_date"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const chk = document.getElementById("if_recur");
      const rec = {
        date, building: v("if_building"), location: v("if_loc"), category: v("if_cat"),
        detail: v("if_detail"), species: v("if_species"), urgency: v("if_urg"), status: v("if_status") || "접수",
        assignee: v("if_assignee"), source: v("if_source") || "LKG", action: v("if_action"), photoUrl: v("if_photo"), recur: !!(chk && chk.checked),
        doneAt: v("if_done"), memo: v("if_memo"),
      };
      if (rec.status === "완료" && !rec.doneAt) rec.doneAt = issueTodayStr();
      const list = getIssues();
      if (i == null) list.unshift(rec); else if (list[i]) list[i] = rec; else return;
      if (i == null) _issSel = "s:0";
      saveIssues(); this.issueClose(); reIssues(); toast("이슈 저장됨 ✓");
    },
    issueOpen(i) {
      if (document.getElementById("issueDetailModal")) return;
      document.body.insertAdjacentHTML("beforeend", issueDetailModal(i));
    },
    issueDetailClose() { const m = document.getElementById("issueDetailModal"); if (m) m.remove(); },
    issueDelete(i) {
      if (!ensureAdmin()) return;
      const list = getIssues(); if (!list[i]) return;
      if (!window.confirm("이 이슈를 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); _issSel = null; saveIssues(); this.issueDetailClose(); reIssues(); toast("이슈 삭제됨 ✓");
    },
    issueQuickDone(i) {
      if (!ensureAdmin()) return;
      const list = getIssues(); if (!list[i]) return;
      list[i].status = "완료";
      if (!list[i].doneAt) list[i].doneAt = issueTodayStr();
      saveIssues(); this.issueDetailClose(); reIssues(); toast("완료 처리됨 ✓");
    },

    /* --- 크루 교육 관리 --- */
    trainingYear(y) { _eduYear = String(y); reTraining(); },
    trainingOpen(name, key) {
      if (document.getElementById("trainingModal")) return;
      document.body.insertAdjacentHTML("beforeend", trainingModal(name, key));
    },
    trainingAddOpen() {
      if (document.getElementById("trainingModal")) return;
      document.body.insertAdjacentHTML("beforeend", trainingModal(null, null));
      const n = document.getElementById("tf_name"); if (n) n.focus();
    },
    trainingClose() { const m = document.getElementById("trainingModal"); if (m) m.remove(); },
    trainingSave() {
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const name = v("tf_name"), key = v("tf_key"), date = v("tf_date");
      if (!name) { const n = document.getElementById("tf_name"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const year = eduCurYear();
      const list = getTraining();
      const idx = list.findIndex((r) => r.name === name && r.key === key && String(r.year) === String(year));
      if (idx >= 0 && !ensureAdmin()) return; // 기존 이수 기록 수정/해제는 관리자 확인
      if (!date) {
        // 이수일 없음 → 미이수 처리 (기존 기록 제거)
        if (idx >= 0) { list.splice(idx, 1); saveTraining(); this.trainingClose(); reTraining(); toast("미이수로 처리됨"); return; }
        const n = document.getElementById("tf_date"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return;
      }
      const rec = { name, key, year, date, method: v("tf_method"), certUrl: "", memo: v("tf_memo") };
      if (idx >= 0) list[idx] = rec; else list.push(rec);
      saveTraining(); this.trainingClose(); reTraining(); toast("이수 기록 저장됨 ✓");
    },
    trainingDelete() {
      if (!ensureAdmin()) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const name = v("tf_name"), key = v("tf_key"), year = eduCurYear();
      const list = getTraining();
      const idx = list.findIndex((r) => r.name === name && r.key === key && String(r.year) === String(year));
      if (idx >= 0) { list.splice(idx, 1); saveTraining(); }
      this.trainingClose(); reTraining(); toast("미이수로 변경됨");
    },
    trainingCsv() {
      const year = eduCurYear();
      const crew = eduCrew();
      const recs = getTraining().filter((r) => String(r.year) === String(year));
      const doneOf = (name, key) => recs.find((r) => r.name === name && r.key === key) || null;
      const head = ["가드너"].concat(EDU_TRAININGS.map((t) => t.full)).concat(["완료율"]);
      const rows = crew.map((c) => {
        let d = 0;
        const cells = EDU_TRAININGS.map((t) => {
          const r = doneOf(c.name, t.key);
          if (r) { d++; return r.date + (r.method ? " (" + r.method + ")" : ""); }
          return "미이수";
        });
        return [c.name].concat(cells).concat([Math.round((d / EDU_TRAININGS.length) * 100) + "%"]);
      });
      const csv = [head].concat(rows).map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\r\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `크루교육이수_${year}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("CSV 내보내기 완료 ✓");
    },

    /* --- 운영 정산 관리 --- */
    settlePlace(c) { _settlePlace = c; reSettle(); },
    settleSearch(v) {
      _settleQuery = String(v).trim().toLowerCase();
      const b = document.querySelector(".stl-table tbody");
      if (b) b.innerHTML = settleRows();
    },
    settleAddOpen() {
      if (document.getElementById("settleModal")) return;
      document.body.insertAdjacentHTML("beforeend", settleModal(null));
      const n = document.getElementById("st_date"); if (n) n.focus();
    },
    settleOpen(i) {
      if (document.getElementById("settleModal")) return;
      document.body.insertAdjacentHTML("beforeend", settleModal(i));
    },
    settleClose() { const m = document.getElementById("settleModal"); if (m) m.remove(); },
    settleSave(i) {
      if (i != null && !ensureAdmin()) return; // 기존 정산 내역 수정은 관리자 확인
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const date = v("st_date"), title = v("st_title"), amount = v("st_amount");
      if (!date) { const n = document.getElementById("st_date"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      if (!title) { const n = document.getElementById("st_title"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      if (amount === "") { const n = document.getElementById("st_amount"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const rec = {
        date, place: v("st_place") || "", category: v("st_cat") || "기타", title, vendor: v("st_vendor"),
        amount: Number(amount) || 0, status: v("st_status") || "예정",
        paidDate: v("st_paid"), statementUrl: v("st_stmt"), photoUrl: v("st_photo"), memo: v("st_memo"),
      };
      const list = getSettle();
      if (i == null) list.unshift(rec); else if (list[i]) list[i] = rec; else return;
      saveSettle(); this.settleClose(); reSettle(); toast("정산 내역 저장됨 ✓");
    },
    settleDelete(i) {
      if (!ensureAdmin()) return;
      const list = getSettle(); if (!list[i]) return;
      if (!window.confirm("이 정산 내역을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); saveSettle(); this.settleClose(); reSettle(); toast("정산 내역 삭제됨 ✓");
    },
    settleCsv() {
      const list = getSettle();
      const head = ["작업일", "장소", "구분", "작업내용", "거래처", "비용", "상태", "정산일", "명세서", "작업사진", "비고"];
      const rows = list.map((x) => [x.date, x.place, x.category, x.title, x.vendor, x.amount, x.status, x.paidDate, x.statementUrl, x.photoUrl, x.memo]);
      const total = list.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      rows.push(["합계", "", "", "", "", total, "", "", "", "", ""]);
      const csv = [head].concat(rows).map((r) => r.map((c) => `"${String(c == null ? "" : c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `운영정산_${issueTodayStr()}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("CSV 내보내기 완료 ✓");
    },

    /* ---------- 월간리포트 (게시판) ---------- */
    /* --- 교체 현황 --- */
    swapMonth(m) { _swMonth = m; reSwaps(); },
    swapFlowOpen() { swFlowOpen(); },
    heatFlowOpen() { htFlowOpen(); },
    settingsUnlock() { if (ensureAdmin()) { stLoad(true); app.innerHTML = views.settings(); } },
    settingsReload() { _mgrs = null; stLoad(true); app.innerHTML = views.settings(); },
    settingsAdd() {
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const bad = (id, msg) => { const n = document.getElementById(id); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } toast(msg, true); };
      const name = v("st_name"), pw = v("st_pw"), pw2 = v("st_pw2");
      const roleEl = document.querySelector('input[name="st_role"]:checked'), role = roleEl ? roleEl.value : "담당자";
      if (!name) return bad("st_name", "이름을 넣어 주세요");
      if (pw.length < 4) return bad("st_pw", "비밀번호는 4자 이상이에요");
      if (pw !== pw2) return bad("st_pw2", "비밀번호 확인이 달라요");
      if (_mgrs.some((m) => m.pin === pw) || pw === entryPw()) return bad("st_pw", "이미 쓰는 비밀번호예요(비밀번호만으로 로그인해요)");
      _mgrs.push({ name, id: "", pin: pw, role, updated: issueTodayStr() });
      stSave(); app.innerHTML = views.settings(); toast(`${name} 계정을 만들었어요 ✓`);
    },
    settingsRole(i, role) {
      const m = _mgrs && _mgrs[i]; if (!m) return;
      if (m.role === "관리자" && role !== "관리자" && _mgrs.filter((x) => x.role === "관리자").length === 1 && !entryPw()) {
        toast("관리자가 한 명은 있어야 해요", true); app.innerHTML = views.settings(); return;
      }
      m.role = role; m.updated = issueTodayStr(); stSave(); app.innerHTML = views.settings(); toast(`${m.name} → ${role}`);
    },
    settingsPw(i) {
      const m = _mgrs && _mgrs[i]; if (!m) return;
      const pw = window.prompt(`${m.name}의 새 비밀번호 (4자 이상)`);
      if (pw === null) return;
      if (pw.trim().length < 4) { toast("비밀번호는 4자 이상이에요", true); return; }
      const pw2 = window.prompt("한 번 더 입력해 주세요");
      if (pw2 === null) return;
      if (pw2.trim() !== pw.trim()) { toast("두 비밀번호가 달라요", true); return; }
      m.pin = pw.trim(); m.updated = issueTodayStr(); stSave(); app.innerHTML = views.settings(); toast("비밀번호를 바꿨어요 ✓");
    },
    settingsDelete(i) {
      const m = _mgrs && _mgrs[i]; if (!m) return;
      if (!window.confirm(`${m.name} 계정을 삭제할까요? 이 계정으로는 더 이상 들어올 수 없어요.`)) return;
      _mgrs.splice(i, 1); stSave(); app.innerHTML = views.settings(); toast("삭제됨 ✓");
    },
    heatStep(d) {
      if (d === 0) { _htY = _now.getFullYear(); _htM = _now.getMonth() + 1; }
      else { _htM += d; if (_htM < 1) { _htM = 12; _htY--; } if (_htM > 12) { _htM = 1; _htY++; } }
      reHeat();
    },
    heatEdit(i) { const old = document.getElementById("heatModal"); if (old) old.remove(); document.body.insertAdjacentHTML("beforeend", heatFormModal(i)); },
    heatClose() { const m = document.getElementById("heatModal"); if (m) m.remove(); },
    heatSave(i) {
      const list = getHeat(), x = list[i]; if (!x) return;
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      if (!v("ht_date")) { toast("날짜를 넣어 주세요", true); return; }
      if (v("ht_temp") === "") { toast("기온을 넣어 주세요", true); return; }
      list[i] = normalizeHeat([{ ...x, date: v("ht_date"), time: v("ht_time"), place: v("ht_place"), zone: v("ht_zone"),
        temp: v("ht_temp"), hum: v("ht_hum"), wind: v("ht_wind"), by: v("ht_by"), action: v("ht_action"), memo: v("ht_memo") }])[0];
      saveHeat(); this.heatClose(); reHeat(); toast("체감온도 기록 저장됨 ✓");
    },
    heatDelete(i) {
      const list = getHeat(); if (!list[i]) return;
      if (!window.confirm("이 체감온도 기록을 삭제할까요?")) return;
      _heatDeleted.push(list[i].id); list.splice(i, 1);
      saveHeat(); this.heatClose(); reHeat(); toast("삭제됨 ✓");
    },
    async heatPdf() {
      const r = htMonth(_htY, _htM), btn = document.getElementById("htPdfBtn");
      const wrap = document.createElement("div");
      wrap.className = "ht-print-host"; wrap.innerHTML = htPrintHTML(r);
      document.body.appendChild(wrap);
      if (btn) { btn.disabled = true; btn.textContent = "PDF 만드는 중…"; }
      try {
        await htLoadPdfLib();
        htPdfColors(wrap.firstElementChild);
        await window.html2pdf().set({
          margin: [10, 10, 12, 10], filename: `체감온도기록_${r.y}-${_pad(r.m)}.pdf`,
          image: { type: "jpeg", quality: 0.96 }, html2canvas: { scale: 2, backgroundColor: "#ffffff", useCORS: true, width: 760 },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }, pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".iss-stat", ".ht-cal__d"] },
        }).from(wrap.firstElementChild).save();
        toast("PDF를 내려받았어요 ✓");
      } catch (e) {
        console.warn("[GARDEN] PDF 생성 실패 — 인쇄로 대신:", e);
        toast("PDF 파일을 만들지 못해 인쇄 화면을 열어요 (PDF로 저장 선택)", true);
        document.body.classList.add("ht-printing"); window.print(); document.body.classList.remove("ht-printing");
      } finally {
        wrap.remove();
        if (btn) { btn.disabled = false; btn.textContent = "PDF 다운로드"; }
      }
    },
    swapSelect(id) {
      _swSel = id; _swMode = "pair";
      document.querySelectorAll(".gg-card").forEach((c) => c.setAttribute("aria-selected", c.dataset.id === id ? "true" : "false"));
      const d = document.getElementById("ggDetail");
      if (!d) return;
      d.innerHTML = swDetailHTML();
      const inner = d.querySelector(".gg-detail__in"); if (inner) inner.classList.add("swap-in");
      d.scrollTop = 0;
      if (swNarrow()) { d.classList.add("open"); const sc = document.getElementById("ggScrim"); if (sc) sc.classList.add("on"); }
    },
    swapDetailClose() {
      const d = document.getElementById("ggDetail"), sc = document.getElementById("ggScrim");
      if (d) d.classList.remove("open"); if (sc) sc.classList.remove("on");
    },
    swapMode(m) {
      _swMode = m;
      const a = document.getElementById("ggPairWrap"), b = document.getElementById("ggSlideWrap");
      if (a) a.hidden = m !== "pair"; if (b) b.hidden = m !== "slide";
      document.querySelectorAll(".gg-mode button").forEach((x, j) => x.setAttribute("aria-pressed", (j === 0) === (m === "pair") ? "true" : "false"));
    },
    swapShot(side, j, btn) {
      const x = swSelected(); if (!x) return;
      const list = side === "before" ? x.before : x.after;
      btn.parentNode.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
      const half = document.querySelector(`#ggBig [data-side="${side}"]`); if (!half) return;
      half.querySelector("img").src = swImg(list[j]);
      half.querySelector(".gg-lab").textContent = `${side === "before" ? "교체 전" : "교체 후"} ${j + 1}/${list.length}`;
    },
    swapZoom(src) {
      document.body.insertAdjacentHTML("beforeend", `<div class="gg-zoom" onclick="this.remove()"><img src="${esc(src)}" alt="" referrerpolicy="no-referrer"/></div>`);
    },
    swapEdit(i, finish) { // 교체 현황은 누구나 수정 (삭제만 관리자 확인)
      this.swapDetailClose();
      document.body.insertAdjacentHTML("beforeend", swapFormModal(i, !!finish));
    },
    swapClose() { const m = document.getElementById("swapFormModal"); if (m) m.remove(); _swDraft = null; },
    swapStatusChange(v) { const f = document.getElementById("sw_date_f"); if (f) f.hidden = v === "예정"; },
    swapKind(k) { const f = document.getElementById("sw_to_f"); if (f) f.hidden = k !== "swap"; },
    swapPhotoRedraw(side) { const el = document.getElementById("sw_ph_" + side); if (el) el.innerHTML = swPhotoSlots(side); },
    async swapPhotoAdd(side, input) {
      const files = Array.from(input.files || []).slice(0, SW_MAX - _swDraft[side].length);
      for (const f of files) { try { _swDraft[side].push(await swShrink(f)); } catch (e) { toast("사진을 읽지 못했어요", true); } }
      this.swapPhotoRedraw(side);
    },
    swapPhotoDel(side, j) { _swDraft[side].splice(j, 1); this.swapPhotoRedraw(side); },
    swapLinkAdd(side) {
      const el = document.getElementById("sw_link"); const v = el ? el.value.trim() : "";
      if (!/^https?:\/\//.test(v)) { if (el) { el.focus(); el.style.borderColor = "var(--red)"; } return; }
      if (_swDraft[side].length >= SW_MAX) { toast(`사진은 최대 ${SW_MAX}장이에요`, true); return; }
      _swDraft[side].push(v); el.value = ""; el.style.borderColor = ""; this.swapPhotoRedraw(side);
    },
    async swapSave(i) {
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const bad = (id) => { const n = document.getElementById(id); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } };
      const kindEl = document.querySelector('input[name="sw_kind"]:checked');
      const rec = {
        id: i == null ? swUid() : getSwaps()[i].id,
        status: v("sw_status") || "완료", planDate: v("sw_plan"), date: v("sw_date"), beforeDate: v("sw_bdate"),
        location: v("sw_loc"), species: v("sw_sp"), kind: kindEl ? kindEl.value : "same", to: v("sw_to"),
        why: v("sw_why"), note: v("sw_note"), by: v("sw_by"), before: [], after: [],
      };
      if (rec.status === "예정") rec.date = "";
      if (rec.status === "완료" && !rec.date) return bad("sw_date");
      if (rec.status === "예정" && !rec.planDate) return bad("sw_plan");
      if (rec.beforeDate && rec.date && rec.beforeDate > rec.date) { toast("교체 전 날짜가 교체 후 날짜보다 늦어요", true); return bad("sw_bdate"); }
      if (!rec.location) return bad("sw_loc");
      if (!rec.species) return bad("sw_sp");
      if (rec.kind === "swap" && !rec.to) return bad("sw_to");
      if (rec.kind === "same") rec.to = rec.species;
      // 새로 고른 사진(dataURL)만 저장소로 올림
      const btn = document.getElementById("sw_save");
      const pending = ["before", "after"].reduce((n, sd) => n + _swDraft[sd].filter((u) => String(u).startsWith("data:")).length, 0);
      let k = 0, failed = 0;
      for (const side of ["before", "after"]) {
        for (const u of _swDraft[side]) {
          if (!String(u).startsWith("data:")) { rec[side].push(u); continue; }
          k++; if (btn) { btn.disabled = true; btn.textContent = `사진 올리는 중… ${k}/${pending}`; }
          try { rec[side].push(await swUpload(u, `${rec.id}_${side === "before" ? "b" : "a"}${rec[side].length + 1}.jpg`)); }
          catch (e) { console.warn("[GARDEN] 교체 사진 업로드 실패:", e); failed++; }
        }
      }
      if (btn) { btn.disabled = false; btn.textContent = "저장"; }
      if (failed && !window.confirm(`사진 ${failed}장을 저장소에 올리지 못했어요.\n사진 없이 저장할까요? (취소하면 입력 내용이 그대로 남아요)`)) {
        // 올라간 사진은 초안에 반영해 두고 다시 시도할 수 있게
        ["before", "after"].forEach((sd) => { _swDraft[sd] = rec[sd].concat(_swDraft[sd].filter((u) => String(u).startsWith("data:"))); this.swapPhotoRedraw(sd); });
        return;
      }
      const list = getSwaps();
      if (i == null) list.unshift(rec); else if (list[i]) list[i] = rec; else return;
      _swSel = rec.id;
      saveSwaps(); this.swapClose(); reSwaps(); toast("교체 기록 저장됨 ✓");
    },
    swapDelete(i) {
      if (!ensureAdmin()) return;
      const list = getSwaps(); if (!list[i]) return;
      if (!window.confirm("이 교체 기록을 삭제할까요? 되돌릴 수 없습니다.")) return;
      list.splice(i, 1); _swSel = null; saveSwaps(); this.swapDetailClose(); reSwaps(); toast("교체 기록 삭제됨 ✓");
    },

    /* --- 월간리포트 (자동 산출) --- */
    rpStep(d) {
      if (!d) { const n = new Date(); _rpY = n.getFullYear(); _rpM = n.getMonth() + 1; }
      else { const t = rpShift(_rpY, _rpM, d); _rpY = t.y; _rpM = t.m; }
      reReport();
    },
    rpPrint() { rpA4Fit(); window.print(); },
    rpCopy() {
      const txt = rpPlainText();
      const ok = () => toast("리포트 요약을 복사했어요 ✓");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(ok).catch(() => window.prompt("아래 내용을 복사하세요", txt));
      } else window.prompt("아래 내용을 복사하세요", txt);
    },
    /* --- 월간 리뷰 보드 v2 --- */
    mbSel(ym) { _mbSel = ym; _mbIssEdit = -1; _mbCmpOpen = -1; _mbCmEdit = ""; reMonthly(); },
    mbRedrawNav() { setTimeout(reMonthly, 0); },
    mbIssEdit(i) { _mbIssEdit = i; reMonthly(); const t = document.getElementById("mb_iss_" + i); if (t) t.focus(); },
    mbIssCancel() { _mbIssEdit = -1; reMonthly(); },
    mbIssSave(i) {
      const t = document.getElementById("mb_iss_" + i), list = getMonthly(); if (!t || !list[i]) return;
      list[i].issues = t.value.split(/\n+/).map((v) => v.trim()).filter(Boolean).join("\n");
      saveMonthly(); _mbIssEdit = -1; reMonthly(); toast("운영 리뷰 저장됨 ✓");
    },
    mbReport(i) {
      const x = getMonthly()[i]; if (!x) return;
      const { y, m } = mbYm(x); const r = rpData(y, m);
      const old = document.getElementById("mbRpModal"); if (old) old.remove();
      document.body.insertAdjacentHTML("beforeend", `<div class="gmodal" id="mbRpModal">
        <div class="gmodal__bd" onclick="GARDEN.mbReportClose()"></div>
        <div class="gmodal__card gmodal__card--wide mb-rp">
          <div class="gmodal__head"><h3>${y}년 ${m}월 월간 리포트</h3>
            <button class="mb-btn is-lime" onclick="GARDEN.mbPdf(${i})">${MB_IC_PDF}PDF 저장 · 리뷰+리포트</button>
            <button class="gmodal__x" onclick="GARDEN.mbReportClose()">×</button></div>
          <div class="mb-rp__b">${mbReportBody(r)}</div>
        </div></div>`);
    },
    mbDoc(i) {
      const list = getMonthly(); if (!list[i] || !isAdminUser()) return;
      const p = ymParts(list[i].month);
      const v = window.prompt(`${p.yr}년 ${+p.mo}월 리뷰 자료 링크를 붙여 넣어 주세요 (드라이브 파일·폴더 주소)\n비우면 연결을 지워요.`, list[i].docUrl || "");
      if (v === null) return;
      const u = v.trim();
      if (u && !/^https?:\/\//i.test(u)) { toast("https:// 로 시작하는 주소를 넣어 주세요", true); return; }
      list[i].docUrl = u; saveMonthly(); reMonthly(); toast(u ? "리뷰 자료 연결됨 ✓" : "리뷰 자료 연결 해제됨");
    },
    mbCmpOpen(i) { _mbCmpOpen = i; _mbCmEdit = ""; reMonthly(); const t = document.getElementById("mr_cin_" + i); if (t) t.focus(); },
    mbCmpClose() { _mbCmpOpen = -1; reMonthly(); },
    mbCmtSend(i) {
      const t = document.getElementById("mr_cin_" + i);
      if (!t || !t.value.trim()) { if (t) t.focus(); return; }
      _mbCmpOpen = -1; this.mrCommentAdd(i);
    },
    mbCmEdit(i, ci) {
      const c = getMonthly()[i] && getMonthly()[i].comments[ci]; if (!c) return;
      if (!(c.author && c.author === currentUser())) { toast("남긴 사람만 수정할 수 있어요", true); return; }
      _mbCmEdit = i + ":" + ci; _mbCmpOpen = -1; reMonthly();
      const t = document.getElementById(`mb_ce_${i}_${ci}`); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
    },
    mbCmEditCancel() { _mbCmEdit = ""; reMonthly(); },
    mbCmEditSave(i, ci) {
      const list = getMonthly(), c = list[i] && list[i].comments && list[i].comments[ci]; if (!c) return;
      if (!(c.author && c.author === currentUser())) { toast("남긴 사람만 수정할 수 있어요", true); return; }
      const t = document.getElementById(`mb_ce_${i}_${ci}`); if (!t) return;
      const v = t.value.replace(/\r/g, "").trim(); if (!v) { toast("내용이 비었어요. 지우려면 삭제를 눌러 주세요", true); t.focus(); return; }
      _mbCmEdit = "";
      if (v !== c.text) { c.text = v; saveMonthly(); toast("코멘트 수정됨 ✓"); }
      reMonthly();
    },
    mbReportClose() { const m = document.getElementById("mbRpModal"); if (m) m.remove(); },
    mbPdf(i) {
      const x = getMonthly()[i]; if (!x) return;
      const { y, m } = mbYm(x); const r = rpData(y, m);
      const old = document.getElementById("mbPrint"); if (old) old.remove();
      const tmp = document.getElementById("rpA4"); if (tmp) tmp.id = "rpA4_off";
      document.body.insertAdjacentHTML("beforeend", `<div id="mbPrint" aria-hidden="true">${mbReviewA4(x)}${rpA4HTML(r)}</div>`);
      rpA4Fit();
      const done = () => { document.body.classList.remove("mb-printing"); const pk = document.getElementById("mbPrint"); if (pk) pk.remove(); const t2 = document.getElementById("rpA4_off"); if (t2) t2.id = "rpA4"; window.removeEventListener("afterprint", done); };
      document.body.classList.add("mb-printing");
      window.addEventListener("afterprint", done);
      setTimeout(() => window.print(), 60);
    },
    monthlyAddOpen() {
      if (document.getElementById("monthlyModal")) return;
      document.body.insertAdjacentHTML("beforeend", monthlyModal(null));
      const n = document.getElementById("mr_month"); if (n) n.focus();
    },
    monthlyEditOpen(i) {
      if (document.getElementById("monthlyModal")) return;
      if (!getMonthly()[i]) return;
      document.body.insertAdjacentHTML("beforeend", monthlyModal(i));
      const n = document.getElementById("mr_month"); if (n) n.focus();
    },
    monthlyClose() { const m = document.getElementById("monthlyModal"); if (m) m.remove(); },
    monthlySave(i) {
      const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
      const month = v("mr_month");
      if (!month) { const n = document.getElementById("mr_month"); if (n) { n.focus(); n.style.borderColor = "var(--red)"; } return; }
      const list = getMonthly();
      // 다른 리뷰와 월 중복 방지(수정 시 자기 자신은 제외)
      if (list.some((r, k) => r.month === month && k !== i)) { toast("이미 해당 월 리뷰가 있습니다", true); return; }
      if (i == null) {
        list.push({ month, meetingDate: v("mr_meet"), attendees: v("mr_att"), issues: "", comments: [] });
        saveMonthly(); this.monthlyClose(); reMonthly(); toast("월간 리뷰 스레드가 열렸어요 ✓");
      } else if (list[i]) {
        list[i].month = month; list[i].meetingDate = v("mr_meet"); list[i].attendees = v("mr_att");
        saveMonthly(); this.monthlyClose(); reMonthly(); toast("리뷰 정보 수정됨 ✓");
      }
    },
    // 게시판 인라인 필드 저장(이슈·미팅일·참석자)
    mrField(el, field) {
      const i = +el.dataset.i; const list = getMonthly(); if (!list[i]) return;
      const val = (el.tagName === "INPUT" ? el.value : el.innerText).replace(/ /g, " ").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
      if (list[i][field] === val) return;
      list[i][field] = val; saveMonthly();
    },
    // 코멘트 등록 (카카오 담당자만)
    mrCommentAdd(i) {
      if (!canComment()) { toast("카카오 담당자와 관리자만 코멘트를 남길 수 있어요", true); return; }
      const inp = document.getElementById("mr_cin_" + i); if (!inp) return;
      const text = (inp.value || "").trim(); if (!text) { inp.focus(); return; }
      const list = getMonthly(); if (!list[i]) return;
      list[i].comments = list[i].comments || [];
      list[i].comments.push({ author: currentUser(), text, at: issueTodayStr() });
      saveMonthly(); reMonthly(); toast("코멘트 등록됨 ✓");
    },
    // 코멘트 인라인 수정 (작성자 본인 또는 관리자)
    mrCommentEdit(el) {
      const i = +el.dataset.i, ci = +el.dataset.ci;
      const list = getMonthly(); if (!list[i] || !list[i].comments || !list[i].comments[ci]) return;
      const c = list[i].comments[ci];
      if (!(c.author === currentUser() || isAdminUser())) return;
      const val = el.innerText.replace(/ /g, " ").replace(/\r/g, "").trim();
      if (c.text === val) return;
      if (!val) return; // 빈 값으로 지우려면 삭제 버튼 사용
      c.text = val; saveMonthly();
    },
    mrCommentDel(i, ci) {
      const list = getMonthly(); if (!list[i] || !list[i].comments || !list[i].comments[ci]) return;
      const c = list[i].comments[ci];
      if (!(c.author === currentUser() || isAdminUser())) { toast("본인 코멘트만 삭제할 수 있어요", true); return; }
      if (!window.confirm("이 코멘트를 삭제할까요?")) return;
      list[i].comments.splice(ci, 1); saveMonthly(); reMonthly(); toast("코멘트 삭제됨 ✓");
    },
    mrDelete(i) {
      const list = getMonthly(); if (!list[i]) return;
      const label = ymParts(list[i].month);
      if (!window.confirm(`${label.yr}년 ${Number(label.mo)}월 리뷰를 삭제할까요?\n코멘트 ${(list[i].comments || []).length}건도 함께 삭제됩니다.`)) return;
      list.splice(i, 1); saveMonthly(); reMonthly(); toast("월간 리뷰 삭제됨 ✓");
    },

    // 확인 하트 토글 (제이미·엘리) — 재렌더 없이 해당 버튼만 갱신
    mrHeart(i, ci) {
      if (!canAck()) { toast("확인 표시는 제이미·링키지랩·엘리만 남길 수 있어요", true); return; }
      const list = getMonthly(); const c = list[i] && list[i].comments && list[i].comments[ci]; if (!c) return;
      c.hearts = Array.isArray(c.hearts) ? c.hearts : [];
      const me = currentUser(); const at = c.hearts.indexOf(me);
      if (at >= 0) c.hearts.splice(at, 1); else c.hearts.push(me);
      saveMonthly();
      const btn = document.querySelector('.mr-heart[data-i="' + i + '"][data-ci="' + ci + '"]');
      if (btn) updateHeartBtn(btn, c.hearts);
    },

    /* ---------- 회의록 스튜디오 (팝업) ---------- */
    mmOpen(i) {
      if (document.getElementById("minutesModal")) return;
      if (!getMonthly()[i]) return;
      document.body.insertAdjacentHTML("beforeend", minutesModal(i));
      const ta = document.getElementById("mm_raw_" + i); if (ta) ta.focus();
    },
    mmClose() { const m = document.getElementById("minutesModal"); if (m) m.remove(); },
    mmPreview(i) {
      const raw = (document.getElementById("mm_raw_" + i) || {}).value || "";
      const prev = document.getElementById("mm_prev_" + i);
      const hint = document.getElementById("mm_hint_" + i);
      if (!prev) return;
      if (!raw.trim()) { prev.hidden = true; if (hint) hint.textContent = "✨ 붙여넣으면 자동으로 요약·결정·액션을 뽑아드려요"; return; }
      const s = mmStructure(raw);
      const block = (h, items, cls) => items.length ? `<div class="mm-prev__sec ${cls || ""}"><p class="mm-prev__h">${h} <em>${items.length}</em></p><ul>${items.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : "";
      prev.innerHTML = `<p class="mm-prev__cap">미리보기 · 저장하면 아래 목록에 남아요</p>` +
        block("📌 핵심 요약", s.summary) + block("✅ 결정사항", s.decisions, "is-dec") + block("🎯 액션 아이템", s.actions, "is-act");
      prev.hidden = false;
      if (hint) hint.textContent = `📌 ${s.summary.length} · ✅ ${s.decisions.length} · 🎯 ${s.actions.length} 자동 추출됨`;
    },
    mmSave(i) {
      const list = getMonthly(); const x = list[i]; if (!x) return;
      const raw = (document.getElementById("mm_raw_" + i) || {}).value || "";
      if (!raw.trim()) { toast("녹취 텍스트를 먼저 붙여넣어 주세요", true); return; }
      const title = ((document.getElementById("mm_title_" + i) || {}).value || "").trim() || (x.month + " 회의록");
      const s = mmStructure(raw);
      x.minutes = Array.isArray(x.minutes) ? x.minutes : [];
      x.minutes.unshift({ id: mrUid(), title, at: issueTodayStr(), raw: raw.trim(), summary: s.summary, decisions: s.decisions, actions: s.actions });
      saveMonthly();
      // 패널을 닫지 않고 목록만 갱신 + 작성창 초기화
      this.mmRefresh(i);
      const ta = document.getElementById("mm_raw_" + i); if (ta) ta.value = "";
      const prev = document.getElementById("mm_prev_" + i); if (prev) { prev.hidden = true; prev.innerHTML = ""; }
      const hint = document.getElementById("mm_hint_" + i); if (hint) hint.textContent = "✨ 붙여넣으면 자동으로 요약·결정·액션을 뽑아드려요";
      toast("회의록 저장됨 ✓ (📌" + s.summary.length + " ✅" + s.decisions.length + " 🎯" + s.actions.length + ")");
    },
    mmRefresh(i) {
      const x = getMonthly()[i]; if (!x) return;
      const list = x.minutes || [];
      const listEl = document.getElementById("mm_list_" + i);
      if (listEl) listEl.innerHTML = list.length ? list.map((m) => mmSaved(x, m, i)).join("") : `<p class="mm-none">저장된 회의록이 없어요. 녹취 텍스트를 붙여넣고 <b>스마트 정리</b>를 눌러보세요.</p>`;
      const badge = document.querySelector('.mm-btn__n[data-i="' + i + '"]');
      if (badge) badge.textContent = list.length ? list.length : "＋";
    },
    mmView(id) {
      const card = document.querySelector('.mm-card[data-mid="' + id + '"]'); if (!card) return;
      const body = card.querySelector(".mm-card__body"); const tg = card.querySelector(".mm-card__toggle");
      const open = body.hidden; body.hidden = !open;
      if (tg) tg.setAttribute("aria-expanded", String(open));
      card.classList.toggle("is-open", open);
    },
    mmFind(i, id) { const x = getMonthly()[i]; return x && (x.minutes || []).find((m) => m.id === id); },
    mmCopy(i, id) {
      const x = getMonthly()[i]; const m = this.mmFind(i, id); if (!m) return;
      const md = mmMarkdown(x, m);
      navigator.clipboard && navigator.clipboard.writeText(md).then(() => toast("회의록 복사됨 ✓ (Markdown)")).catch(() => toast("복사 실패", true));
    },
    mmDownload(i, id) {
      const x = getMonthly()[i]; const m = this.mmFind(i, id); if (!m) return;
      const md = mmMarkdown(x, m);
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob); const a = document.createElement("a");
      a.href = url; a.download = (m.title || x.month + "-회의록").replace(/[\\/:*?"<>|]/g, "_") + ".md";
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast("회의록 .md 내려받기 ✓");
    },
    mmDelete(i, id) {
      const list = getMonthly(); const x = list[i]; if (!x || !x.minutes) return;
      const idx = x.minutes.findIndex((m) => m.id === id); if (idx < 0) return;
      if (!window.confirm("이 회의록을 삭제할까요?")) return;
      x.minutes.splice(idx, 1); saveMonthly(); this.mmRefresh(i); toast("회의록 삭제됨 ✓");
    },

    wbException(dateStr) {
      const b = getBoard();
      b.exceptions = b.exceptions || [];
      const idx = b.exceptions.findIndex((e) => e.date === dateStr);
      const cur = idx >= 0 ? b.exceptions[idx].label : "";
      const md = dateStr.slice(5).replace("-", "/");
      const val = window.prompt(md + " 변동사항 (예: 제헌절 휴무 · 연차 · 우천 순연)\n비우면 삭제됩니다.", cur);
      if (val === null) return;
      if (val.trim() === "") {
        if (idx >= 0) b.exceptions.splice(idx, 1);
      } else if (idx >= 0) {
        b.exceptions[idx].label = val.trim();
      } else {
        b.exceptions.push({ date: dateStr, label: val.trim() });
      }
      saveBoard(); reBoard();
    },
  };
  window.GARDEN = GARDEN;
  // SLA(js/sla.js)가 다른 메뉴 기록을 근거로 읽어 가도록 읽기 전용으로 열어 둠
  window.GD = {
    getCrew, getTraining, getSafetyMeetings, getSafetyChecks, getIncidents, getIssues,
    getSettle, getSwaps, getHeat, getMonthly, htFeel, eduTrainings: EDU_TRAININGS,
    role: () => currentRole(), go: (v) => { location.hash = "#" + v; },
  };

  /* ---------- theme ---------- */
  const root = document.documentElement;
  const themeBtn = document.getElementById("themeToggle");
  const themeLabel = document.getElementById("themeLabel");
  function applyTheme(t) {
    root.setAttribute("data-theme", t);
    themeLabel.textContent = t === "dark" ? "DARK" : "LIGHT";
    try { localStorage.setItem("garden-theme", t); } catch (e) {}
  }
  themeBtn.addEventListener("click", () =>
    applyTheme(root.getAttribute("data-theme") === "dark" ? "light" : "dark"));
  try {
    const saved = localStorage.getItem("garden-theme");
    applyTheme(saved || "light"); // 게임즈 가든처럼 밝은 화면이 기본
  } catch (e) { applyTheme("light"); }

  /* ---------- data source: Apps Script API → fallback mock ---------- */
  // 시트 전체 응답(약 60KB)을 이 기기에 저장해 두고, 다음 방문 땐 저장본으로 즉시 그린 뒤
  // 뒤에서 새로 받아 바뀐 게 있을 때만 다시 그림 (stale-while-revalidate) — GAS 응답이 7~9초라서
  const API_CACHE_KEY = "garden-api-cache";
  let _apiCacheStr = "";
  function loadRemote() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url) return; // API 미설정 → 목 데이터 유지
    try {
      const c = localStorage.getItem(API_CACHE_KEY);
      if (c) { const j = JSON.parse(c); if (j && typeof j === "object") { _apiCacheStr = c; applyRemote(j); } }
    } catch (e) { _apiCacheStr = ""; }
    fetch(url, { redirect: "follow" })
      .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((txt) => {
        if (_apiCacheStr && txt === _apiCacheStr) { _booting = false; return; } // 저장본과 같음 → 다시 그리지 않음
        const json = JSON.parse(txt);
        if (json && typeof json === "object") { try { localStorage.setItem(API_CACHE_KEY, txt); } catch (e) {} _apiCacheStr = txt; }
        applyRemote(json);
      })
      .catch((err) => {
        _booting = false;
        console.warn("[GARDEN] API 로드 실패, " + (_apiCacheStr ? "저장본" : "목 데이터") + " 사용:", err);
        if (!_apiCacheStr) render(currentView());       // 스켈레톤 해제 (빈 상태/목 데이터 표시)
      });
  }
  function applyRemote(json) {
        _booting = false;
        if (json && typeof json === "object") {
          // 빈 값(빈 배열/빈 문자열)은 무시 → 백엔드 미설정 시 목 데이터 보존
          Object.keys(json).forEach((k) => {
            if (SUPA && SUPA_MIGRATED_KEYS.indexOf(k) >= 0) return; // Supabase가 최신 소스
            const v = json[k];
            if (v == null) return;
            if (Array.isArray(v) && v.length === 0) return;
            if (typeof v === "string" && v === "") return;
            D[k] = v;
          });
          // 로컬 편집이 없으면 시트 데이터로 보드 갱신
          let hasLocal = false;
          try { hasLocal = !!localStorage.getItem(WB_KEY); } catch (e) {}
          if (!hasLocal) _board = null;
          let hasPl = false;
          try { hasPl = !!localStorage.getItem(PL_KEY); } catch (e) {}
          if (!hasPl) _plants = null;   // 로컬 편집 없으면 시트 데이터로 갱신
          // 크루는 시트가 항상 최신 소스 — 로컬 캐시가 있어도 새로 불러온 시트 데이터로 갱신
          // (편집은 어차피 즉시 시트로 저장되므로, 로컬 캐시를 우선하면 시트 직접 수정분이 반영되지 않음)
          _crew = null;
          try { localStorage.removeItem(CREW_KEY); } catch (e) {}
          // 산업안전보건 회의·점검 기록도 시트가 항상 최신 소스
          _safetyMeetings = null;
          try { localStorage.removeItem(SAFETY_KEY); } catch (e) {}
          _safetyChecks = null;
          try { localStorage.removeItem(CHECK_KEY); } catch (e) {}
          _safetyIncidents = null;
          try { localStorage.removeItem(SIC_KEY); } catch (e) {}
          // 식물 이슈도 시트가 항상 최신 소스 (여러 담당자 이력 누적)
          _issues = null;
          try { localStorage.removeItem(PI_KEY); } catch (e) {}
          // 크루 교육 이수도 시트가 항상 최신 소스
          _training = null;
          try { localStorage.removeItem(EDU_KEY); } catch (e) {}
          // 운영 정산도 시트가 항상 최신 소스
          _settle = null;
          try { localStorage.removeItem(STL_KEY); } catch (e) {}
          // 공지사항도 시트가 항상 최신 소스(여러 이력 누적)
          // 방금(2분 안) 이 기기에서 고친 공지는 시트 반영 전일 수 있으니 덮어쓰지 않음
          if (Date.now() - _noticeEditAt > 120000) {
            _notices = null;
            try { localStorage.removeItem(NOTICE_KEY); } catch (e) {}
          }
          // 교체 현황도 시트가 항상 최신 소스
          _swaps = null;
          _heat = null; // 체감온도: 시트 + 이 기기에서 방금 기록한 것(getHeat에서 합침)
          try { localStorage.removeItem(SW_KEY); } catch (e) {}
          // 월간리포트도 시트가 항상 최신 소스(여러 이력 누적)
          _monthly = null;
          try { localStorage.removeItem(MR_KEY); } catch (e) {}
          // 새 데이터가 늦게 도착했을 때 사용자가 입력 중이면 화면을 갈아엎지 않음(데이터만 바꿔 두고 다음 동작 때 반영)
          const ae = document.activeElement;
          const typing = ae && app.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.type !== "button";
          if (!typing) render(currentView());    // 다시 렌더
        } else {
          render(currentView());    // 스켈레톤 해제
        }
  }

  /* ---------- data source: Supabase (이관된 화면만) ---------- */
  function loadSupaGroup1() {
    if (!SUPA) return;
    Promise.all([
      supaSelectAll("notices", (r) => ({ date: r.date || "", text: r.text || "", author: r.author || "" })),
      supaSelectAll("settlement", (r) => ({
        date: r.date || "", place: r.place || "", category: r.category || "", title: r.title || "",
        vendor: r.vendor || "", amount: Number(r.amount) || 0, status: r.status || "",
        paidDate: r.paid_date || "", statementUrl: r.statement_url || "", photoUrl: r.photo_url || "", memo: r.memo || "",
      })),
      supaSelectAll("plant_issues", (r) => ({
        date: r.date || "", building: r.building || "", location: r.location || "", category: r.category || "",
        detail: r.detail || "", species: r.species || "", urgency: r.urgency || "", status: r.status || "",
        assignee: r.assignee || "", source: r.source || "", action: r.action || "", photoUrl: r.photo_url || "",
        recur: !!r.recur, doneAt: r.done_at || "", memo: r.memo || "",
      })),
      supaSelectAll("training_records", (r) => ({
        name: r.name || "", key: r.key || "", year: String(r.year || ""), date: r.date || "",
        method: r.method || "", certUrl: r.cert_url || "", memo: r.memo || "",
      })),
      supaSelectAll("safety_meetings", (r) => ({ date: r.date || "", org: r.org || "", title: r.title || "", attendees: r.attendees || "", link: r.link || "" })),
      supaSelectAll("safety_checks", (r) => ({
        title: r.title || "", date: r.date || "", org: r.org || "", result: r.result || "양호",
        action: r.action || "", sentDate: r.sent_date || "", driveUrl: r.drive_url || "", done: !!r.done,
      })),
      supaSelectAll("safety_incidents", (r) => ({
        date: r.date || "", type: r.type || "", place: r.place || "", status: r.status || "",
        resolvedDate: r.resolved_date || "", content: r.content || "", action: r.action || "", memo: r.memo || "",
      })),
    ]).then(([notices, settlement, plantIssues, trainingRecords, safetyMeetings, safetyChecks, safetyIncidents]) => {
      _booting = false;
      D.notices = notices; D.settlement = settlement; D.plantIssues = plantIssues; D.trainingRecords = trainingRecords;
      D.safetyMeetings = safetyMeetings; D.safetyChecks = safetyChecks; D.safetyIncidents = safetyIncidents;
      if (Date.now() - _noticeEditAt > 120000) { _notices = null; try { localStorage.removeItem(NOTICE_KEY); } catch (e) {} }
      _settle = null; try { localStorage.removeItem(STL_KEY); } catch (e) {}
      _issues = null; try { localStorage.removeItem(PI_KEY); } catch (e) {}
      _training = null; try { localStorage.removeItem(EDU_KEY); } catch (e) {}
      _safetyMeetings = null; try { localStorage.removeItem(SAFETY_KEY); } catch (e) {}
      _safetyChecks = null; try { localStorage.removeItem(CHECK_KEY); } catch (e) {}
      _safetyIncidents = null; try { localStorage.removeItem(SIC_KEY); } catch (e) {}
      render(currentView());
    }).catch((err) => {
      _booting = false;
      console.warn("[GARDEN] Supabase 로드 실패:", err);
      render(currentView());
    });
  }

  /* ---------- 입장 비밀번호 게이트 (담당자별 · 시트 관리) ---------- */
  const ENTRY_KEY = "garden-entry-ok";
  const WHO_KEY = "garden-entry-who";
  function entryPw() { return String((window.CONFIG && window.CONFIG.ENTRY_PASSWORD) || "").trim(); }
  function entryEnabled() {
    const hasApi = !!(window.CONFIG && window.CONFIG.API_URL || "").trim();
    return !!entryPw() || hasApi; // 마스터 비번 또는 담당자(시트) 사용 가능
  }
  function entryAuthed() {
    if (!entryEnabled()) return true;
    try { return localStorage.getItem(ENTRY_KEY) === "1"; } catch (e) { return false; }
  }
  function loadManagers() {
    const url = (window.CONFIG && window.CONFIG.API_URL || "").trim();
    if (!url) return Promise.resolve([]);
    return fetch(url + "?action=managers&cb=" + Date.now())
      .then((r) => r.json()).then((j) => (j && j.managers) || []).catch(() => []);
  }
  function bootApp() {
    if ((window.CONFIG && window.CONFIG.API_URL || "").trim() || SUPA) _booting = true;
    render(currentView());
    loadRemote();
    loadSupaGroup1();
    try { const who = localStorage.getItem(WHO_KEY); const el = document.getElementById("whoami"); if (who && el) el.textContent = who + "님" + (currentRole() ? ` · ${currentRole()}` : ""); } catch (e) {}
  }
  function showEntryGate() {
    const g = document.createElement("div");
    g.className = "gate";
    g.id = "gate";
    g.innerHTML = `
      <div class="gate__card" id="gate_card">
        <div class="gate__brand"><img class="gate__icon" src="favicon.svg" alt=""/><span>AGIT GARDEN</span></div>
        <p class="gate__sub">비밀번호를 입력하세요</p>
        <input class="gate__input" id="gate_pw" type="password" placeholder="비밀번호" autocomplete="current-password"/>
        <button class="btn btn--primary gate__btn" id="gate_btn">입장</button>
        <p class="gate__err" id="gate_err"></p>
      </div>`;
    document.body.appendChild(g);
    const input = document.getElementById("gate_pw");
    const err = document.getElementById("gate_err");
    const card = document.getElementById("gate_card");
    const mgrP = loadManagers();
    const enter = (who, role) => {
      try { localStorage.setItem(ENTRY_KEY, "1"); if (who) localStorage.setItem(WHO_KEY, who); localStorage.setItem(ROLE_KEY, role || "담당자"); } catch (e) {}
      g.remove();
      if (role === "가드너" && (!location.hash || location.hash === "#dashboard")) location.hash = "#heat"; // 가드너는 현장 기록 화면부터
      bootApp();
    };
    const fail = () => {
      err.textContent = "비밀번호가 올바르지 않습니다.";
      input.value = ""; input.focus();
      card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
    };
    const submit = () => {
      const pin = (input.value || "").trim();
      if (!pin) return;
      const master = entryPw();
      if (master && pin === master) { enter("관리자", "관리자"); return; }
      err.textContent = "확인 중…";
      mgrP.then((mgrs) => {
        const list = normalizeMgrs(mgrs);
        const mgr = list.find((m) => m.pin === pin); // 비밀번호만으로 로그인
        if (mgr) enter(mgr.name, mgr.role); else fail();
      });
    };
    document.getElementById("gate_btn").addEventListener("click", submit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    input.focus();
  }

  /* ---------- boot ---------- */
  if (entryAuthed()) bootApp();
  else showEntryGate();
})();
