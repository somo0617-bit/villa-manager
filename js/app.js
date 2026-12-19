/* ============================================================
   빌라매니저 — 다가구 주택관리 & 스마트 고지서
   서버 없는 1안(데모·즉시 판매형): 모든 데이터는 localStorage,
   스마트 고지서는 URL(?bill=...)에 압축 데이터를 담아 전달합니다.
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 오류 수집(검증용) ---------- */
  window.__vmErrors = [];
  window.addEventListener('error', function (e) { window.__vmErrors.push(String(e.message || e.error || 'error')); });
  window.addEventListener('unhandledrejection', function (e) { window.__vmErrors.push('unhandledrejection: ' + String(e.reason)); });

  /* ============================================================
     1. 상수 · 유틸
     ============================================================ */
  const STORAGE_KEY = 'villa-manager.v1';

  const ITEMS = [
    { key: 'base', label: '기본관리비' },
    { key: 'water', label: '수도' },
    { key: 'electric', label: '전기' },
    { key: 'internet', label: '인터넷' },
    { key: 'parking', label: '주차' },
    { key: 'cleaning', label: '청소' },
    { key: 'other', label: '기타' }
  ];

  const STATUS_LABEL = { unpaid: '미납', paid: '완납', partial: '부분납' };

  const FIELD_LIST = [
    { key: 'building', label: '건물명' },
    { key: 'room', label: '호수' },
    { key: 'name', label: '세입자명' },
    { key: 'phone', label: '연락처' },
    { key: 'deposit', label: '보증금' },
    { key: 'rent', label: '월세' },
    { key: 'baseFee', label: '기본관리비' },
    { key: 'leaseStart', label: '계약시작일' },
    { key: 'leaseEnd', label: '계약종료일' },
    { key: 'status', label: '상태' }
  ];
  const FIELD_LABEL = {};
  FIELD_LIST.forEach(function (f) { FIELD_LABEL[f.key] = f.label; });
  const REQ_FIELDS = { building: true, room: true, name: true };

  const FIELD_SYNONYMS = {
    building: ['건물명', '건물', '주택명', '빌라명', '건물이름', '주택', '빌딩', '다가구명', '아파트명', '빌라', '건물명칭', '주택이름'],
    room: ['호수', '호실', '호', '방번호', '세대', '룸', '호수번호', '세대호수'],
    name: ['세입자', '성명', '임차인', '이름', '세입자명', '임차인명', '입주자', '입주자명', '계약자', '계약자명', '세입자성명'],
    phone: ['연락처', '전화번호', '휴대폰', '휴대전화', '전화', '휴대폰번호', '핸드폰', '폰번호', '연락처번호', '휴대전화번호'],
    deposit: ['보증금', '임대보증금'],
    rent: ['월세', '월임대료', '임대료', '월세금액', '월 임대료'],
    baseFee: ['기본관리비', '관리비', '기본관리비용', '월관리비', '기본 관리비', '관리비(기본)'],
    leaseStart: ['계약시작일', '계약시작', '시작일', '임대시작일', '입주일', '계약시작일자', '계약 시작일'],
    leaseEnd: ['계약종료일', '계약종료', '종료일', '임대종료일', '만료일', '계약종료일자', '계약 종료일'],
    status: ['상태', '거주상태', '입주상태', '계약상태', '입주여부']
  };

  const WD = ['일', '월', '화', '수', '목', '금', '토'];

  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseYMD(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const dt = new Date(+m[1], +m[2] - 1, +m[3]);
    if (isNaN(dt.getTime())) return null;
    return dt;
  }
  function todayYMD() { const d = new Date(); d.setHours(0, 0, 0, 0); return fmtDate(d); }
  function currentYm() { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }
  function addDays(d, n) { const x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function daysBetween(fromYmd, toYmd) {
    const a = parseYMD(fromYmd), b = parseYMD(toYmd);
    if (!a || !b) return null;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }
  function daysInMonth(ym) {
    const p = String(ym || '').split('-');
    const y = +p[0], m = +p[1];
    if (!y || !m) return 30;
    return new Date(y, m, 0).getDate();
  }
  function ymLabel(ym) {
    const p = String(ym || '').split('-');
    if (p.length < 2) return ym || '';
    return p[0] + '년 ' + (+p[1]) + '월';
  }
  function won(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  let _uidSeq = 0;
  function uid(prefix) {
    _uidSeq += 1;
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + _uidSeq.toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function prettyDue(ymd) {
    if (!ymd) return '-';
    const dt = parseYMD(ymd);
    if (!dt) return esc(ymd);
    return dt.getFullYear() + '.' + pad2(dt.getMonth() + 1) + '.' + pad2(dt.getDate()) + ' (' + WD[dt.getDay()] + ')';
  }
  function colLetter(i) {
    let s = '';
    let n = i;
    while (n >= 0) { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; }
    return s;
  }

  /* ============================================================
     2. 상태 · 저장소
     ============================================================ */
  function defaultSettings() {
    return {
      companyName: '(주)한빛주택관리',
      contact: '010-0000-1234',
      bankName: '가상은행',
      accountNo: '110-000-000000',
      accountHolder: '(주)한빛주택관리',
      dueType: 'eom',
      dueDay: 25,
      billMemo: '입금 시 세입자 성명(호수)으로 입금해 주세요.'
    };
  }

  let state = null;

  function normalizeState(s) {
    const st = {
      settings: Object.assign(defaultSettings(), s.settings || {}),
      buildings: Array.isArray(s.buildings) ? s.buildings.filter(Boolean).map(function (b) {
        return { id: b.id || uid('b'), name: String(b.name || '이름 없는 건물'), address: String(b.address || '') };
      }) : [],
      tenants: Array.isArray(s.tenants) ? s.tenants.filter(Boolean).map(function (t) {
        return {
          id: t.id || uid('t'),
          buildingId: t.buildingId || '',
          room: String(t.room == null ? '' : t.room),
          name: String(t.name || ''),
          phone: String(t.phone || ''),
          deposit: Number(t.deposit) || 0,
          rent: Number(t.rent) || 0,
          baseFee: Number(t.baseFee) || 0,
          leaseStart: t.leaseStart || '',
          leaseEnd: t.leaseEnd || '',
          status: t.status === '퇴실' ? '퇴실' : '입주',
          memo: String(t.memo || '')
        };
      }) : [],
      bills: s.bills && typeof s.bills === 'object' ? s.bills : {},
      allocations: s.allocations && typeof s.allocations === 'object' ? s.allocations : {},
      meta: s.meta && typeof s.meta === 'object' ? s.meta : {}
    };
    return st;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const s = JSON.parse(raw);
      if (!s || !Array.isArray(s.tenants) || !Array.isArray(s.buildings)) return false;
      state = normalizeState(s);
      return true;
    } catch (e) {
      console.warn('저장된 데이터를 불러오지 못했습니다.', e);
      return false;
    }
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { showToast('브라우저 저장 공간이 부족해 저장하지 못했습니다.', 'error'); }
  }

  /* ============================================================
     3. 샘플 데이터 (100% 가상)
     ============================================================ */
  function buildSampleState() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const off = function (n) { return fmtDate(addDays(today, n)); };
    const ym = currentYm();

    const b1 = { id: 'b_haoreum', name: '해오름빌', address: '가상시 미래구 해오름로 12' };
    const b2 = { id: 'b_daon', name: '다온빌리지', address: '가상시 미래구 다온길 8' };

    const defs = [
      // 해오름빌 8세대
      [b1, '101', '김하늘', 10000000, 450000, 60000, -355, 11],
      [b1, '102', '이서준', 10000000, 450000, 60000, -700, 200],
      [b1, '201', '박지민', 15000000, 500000, 65000, -340, 25],
      [b1, '202', '최유나', 15000000, 500000, 65000, -500, 320],
      [b1, '301', '정도윤', 20000000, 550000, 70000, -400, 430],
      [b1, '302', '강소율', 20000000, 550000, 70000, -260, 105],
      [b1, '401', '조은우', 25000000, 600000, 75000, -600, 150],
      [b1, '402', '윤채원', 25000000, 600000, 75000, -90, 640],
      // 다온빌리지 6세대
      [b2, '101', '임하준', 8000000, 400000, 55000, -300, 17],
      [b2, '102', '한지아', 8000000, 400000, 55000, -420, 500],
      [b2, '201', '오세아', 12000000, 450000, 58000, -380, 340],
      [b2, '202', '서도현', 12000000, 450000, 58000, -150, 215],
      [b2, '301', '신예린', 15000000, 500000, 60000, -520, 190],
      [b2, '302', '권태오', 15000000, 500000, 60000, -350, 400]
    ];

    const water = [14000, 16000, 18000, 15000, 17000, 13000, 16000, 15000, 12000, 14000, 13000, 15000, 12000, 14000];
    const electric = [24000, 28000, 21000, 32000, 26000, 23000, 30000, 27000, 19000, 22000, 20000, 25000, 18000, 21000];
    // 해오름빌 청소비 총액 80,000원 → 8세대 10,000원씩 / 다온빌리지 30,000원 → 6세대 5,000원씩 (1/N 배분 예시)
    const cleaningShare = [10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 5000, 5000, 5000, 5000, 5000, 5000];

    const tenants = [];
    const bills = {};
    defs.forEach(function (row, k) {
      const b = row[0];
      const t = {
        id: 't_' + b.id.slice(2, 4) + '_' + row[1],
        buildingId: b.id,
        room: row[1],
        name: row[2],
        phone: '010-0000-' + pad2(String(k + 1)).padStart(4, '0'),
        deposit: row[3],
        rent: row[4],
        baseFee: row[5],
        leaseStart: off(row[6]),
        leaseEnd: off(row[7]),
        status: '입주',
        memo: ''
      };
      tenants.push(t);
      let status = 'paid';
      if (k % 7 === 3) status = 'unpaid';
      if (k % 7 === 5) status = 'partial';
      const items = {
        base: row[5],
        water: water[k],
        electric: electric[k],
        internet: (k === 2 || k === 9) ? 0 : 15000,
        parking: (k === 0 || k === 8) ? 10000 : 0,
        cleaning: cleaningShare[k],
        other: 0
      };
      let paid = 0;
      if (status === 'partial') {
        const tot = Object.keys(items).reduce(function (s, key) { return s + items[key]; }, 0);
        paid = Math.floor(tot / 2 / 1000) * 1000;
      }
      bills[ym + '|' + t.id] = { items: items, status: status, paid: paid };
    });

    const allocations = {};
    allocations[ym + '|' + b1.id] = { water: 0, electric: 0, cleaning: 80000, appliedAt: new Date().toISOString(), units: 8 };
    allocations[ym + '|' + b2.id] = { water: 0, electric: 0, cleaning: 30000, appliedAt: new Date().toISOString(), units: 6 };

    return normalizeState({
      settings: defaultSettings(),
      buildings: [b1, b2],
      tenants: tenants,
      bills: bills,
      allocations: allocations,
      meta: { sample: true }
    });
  }

  /* ============================================================
     4. 청구 · 수납 계산
     ============================================================ */
  function buildingById(id) { return state.buildings.find(function (b) { return b.id === id; }) || null; }
  function buildingName(id) { const b = buildingById(id); return b ? b.name : '이름 없는 건물'; }
  function billKey(ym, tid) { return ym + '|' + tid; }
  function getBill(ym, tid) { return state.bills[billKey(ym, tid)] || null; }
  function activeTenants() { return state.tenants.filter(function (t) { return t.status !== '퇴실'; }); }

  function dueDateFor(ym, settings) {
    const s = settings || state.settings;
    if (s.dueType === 'day' && s.dueDay) {
      const dd = Math.min(Math.max(1, Number(s.dueDay) || 25), daysInMonth(ym));
      return ym + '-' + pad2(dd);
    }
    return ym + '-' + pad2(daysInMonth(ym));
  }

  function billTotal(bill) {
    if (!bill || !bill.items) return 0;
    return ITEMS.reduce(function (s, it) { return s + Math.max(0, Number(bill.items[it.key]) || 0); }, 0);
  }
  function billPaidAmount(bill) {
    if (!bill) return 0;
    const tot = billTotal(bill);
    if (bill.status === 'paid') return tot;
    if (bill.status === 'partial') return Math.min(tot, Math.max(0, Number(bill.paid) || 0));
    return 0;
  }

  function prevBillItems(tid, ym) {
    let best = null, bestYm = '';
    Object.keys(state.bills).forEach(function (k) {
      const p = k.split('|');
      if (p[1] === tid && p[0] < ym && p[0] > bestYm) { bestYm = p[0]; best = state.bills[k]; }
    });
    return best ? Object.assign({}, best.items) : null;
  }

  function makeDefaultBill(tenant, ym) {
    const prev = prevBillItems(tenant.id, ym);
    const items = {};
    ITEMS.forEach(function (it) {
      if (prev && prev[it.key] != null) items[it.key] = Math.max(0, Number(prev[it.key]) || 0);
      else items[it.key] = it.key === 'base' ? Math.max(0, Number(tenant.baseFee) || 0) : 0;
    });
    return { items: items, status: 'unpaid', paid: 0 };
  }

  function ensureBillsForMonth(ym) {
    let created = 0;
    state.tenants.forEach(function (t) {
      if (t.status === '퇴실') return;
      const k = billKey(ym, t.id);
      if (!state.bills[k]) { state.bills[k] = makeDefaultBill(t, ym); created += 1; }
    });
    return created;
  }

  function tenantSortKey(t) {
    const bi = state.buildings.findIndex(function (b) { return b.id === t.buildingId; });
    return String(bi < 0 ? 999 : bi) + '|' + String(t.room).padStart(8, '0');
  }
  function sortedTenants(list) {
    return list.slice().sort(function (a, b) {
      const ka = tenantSortKey(a), kb = tenantSortKey(b);
      if (ka !== kb) return ka < kb ? -1 : 1;
      return String(a.name).localeCompare(String(b.name), 'ko');
    });
  }

  function billingRows(ym, buildingId) {
    const out = [];
    state.tenants.forEach(function (t) {
      if (buildingId && buildingId !== 'all' && t.buildingId !== buildingId) return;
      const bill = state.bills[billKey(ym, t.id)];
      if (!bill) return;
      out.push({ tenant: t, bill: bill });
    });
    out.sort(function (a, b) {
      const ka = tenantSortKey(a.tenant), kb = tenantSortKey(b.tenant);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    return out;
  }

  function summarize(ym, buildingId) {
    const rows = billingRows(ym, buildingId);
    let billed = 0, paid = 0, unpaidCnt = 0;
    rows.forEach(function (r) {
      const tot = billTotal(r.bill);
      billed += tot;
      paid += billPaidAmount(r.bill);
      if (r.bill.status !== 'paid' && tot > 0) unpaidCnt += 1;
    });
    const unpaid = Math.max(0, billed - paid);
    const rate = billed > 0 ? Math.round((paid / billed) * 1000) / 10 : 0;
    return { count: rows.length, billed: billed, paid: paid, unpaid: unpaid, rate: rate, unpaidCnt: unpaidCnt };
  }

  /* ============================================================
     5. 스마트 고지서 — payload · 인코딩 · 카드 렌더
     ============================================================ */
  function buildBillPayload(tenant, ym) {
    const bill = getBill(ym, tenant.id);
    const s = state.settings;
    const items = [];
    if (bill) {
      ITEMS.forEach(function (it) {
        const amt = Math.max(0, Number(bill.items[it.key]) || 0);
        if (amt > 0) items.push([it.label, amt]);
      });
    }
    const tot = bill ? billTotal(bill) : 0;
    const st = bill ? bill.status : 'unpaid';
    return {
      v: 1,
      ym: ym,
      b: buildingName(tenant.buildingId),
      r: tenant.room,
      n: tenant.name,
      it: items,
      tot: tot,
      due: dueDateFor(ym),
      bn: s.bankName || '',
      ba: s.accountNo || '',
      bh: s.accountHolder || '',
      co: s.companyName || '',
      tel: s.contact || '',
      memo: s.billMemo || '',
      st: st,
      pd: st === 'partial' ? billPaidAmount(bill) : (st === 'paid' ? tot : 0)
    };
  }

  function bytesToB64url(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlToBytes(str) {
    let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function encodeBillPayload(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (window.pako) {
      try { return 'z' + bytesToB64url(window.pako.deflateRaw(bytes)); } catch (e) { /* fall through */ }
    }
    return 'b' + bytesToB64url(bytes);
  }
  function decodeBillPayload(str) {
    const flag = str.charAt(0);
    let data = b64urlToBytes(str.slice(1));
    if (flag === 'z') {
      if (!window.pako) throw new Error('압축 해제 모듈을 불러오지 못했습니다.');
      data = window.pako.inflateRaw(data);
    } else if (flag !== 'b') {
      throw new Error('알 수 없는 고지서 형식입니다.');
    }
    return JSON.parse(new TextDecoder().decode(data));
  }
  function buildBillLink(payload) {
    return location.origin + location.pathname + '?bill=' + encodeBillPayload(payload);
  }

  function dueDdayText(due, st) {
    if (st === 'paid') return '';
    const d = daysBetween(todayYMD(), due);
    if (d == null) return '';
    if (d > 0) return 'D-' + d;
    if (d === 0) return '오늘 마감';
    return '기한 ' + (-d) + '일 지남';
  }

  function billCardInner(d) {
    const items = Array.isArray(d.it) ? d.it : [];
    const total = Math.max(0, Number(d.tot) || 0);
    const st = d.st === 'paid' ? 'paid' : d.st === 'partial' ? 'partial' : 'unpaid';
    const due = prettyDue(d.due);
    const dday = dueDdayText(d.due, st);
    const statusText = st === 'paid' ? '납부완료' : st === 'partial' ? ('부분납 ' + won(d.pd) + '원') : '미납';
    const telDigits = String(d.tel || '').replace(/[^\d+]/g, '');
    return '' +
      '<div class="bc-top">' +
        '<div class="bc-co">' + esc(d.co || '관리업체') + '</div>' +
        '<div class="bc-title">' + esc(ymLabel(d.ym)) + ' 관리비 고지서</div>' +
        '<div class="bc-loc">' + esc(d.b || '') + ' ' + esc(d.r || '') + '호</div>' +
      '</div>' +
      '<div class="bc-body">' +
        '<div class="bc-to">' +
          '<div class="bc-name"><span class="bc-label">세입자</span> <b>' + esc(d.n || '') + '</b> 님</div>' +
          '<span class="bc-st ' + st + '">' + esc(statusText) + '</span>' +
        '</div>' +
        '<div class="bc-amount">' +
          '<div class="bc-label">청구 금액</div>' +
          '<div class="bc-total">' + won(total) + '<small>원</small></div>' +
          '<div class="bc-due">납부기한 <b>' + due + '</b>' + (dday ? ' <span class="bc-dday">' + esc(dday) + '</span>' : '') + '</div>' +
        '</div>' +
        '<div class="bc-section-title">항목별 상세 내역</div>' +
        '<table class="bc-table"><tbody>' +
          (items.length
            ? items.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td class="bc-amt">' + won(x[1]) + '원</td></tr>'; }).join('')
            : '<tr><td colspan="2" class="bc-none">청구 내역이 없습니다</td></tr>') +
        '</tbody><tfoot><tr><td>합계</td><td class="bc-amt">' + won(total) + '원</td></tr></tfoot></table>' +
        '<div class="bc-bank">' +
          '<div class="bc-bank-info">' +
            '<div class="bc-bank-name">' + esc(d.bn || '입금 계좌') + '</div>' +
            '<div class="bc-acc">' + esc(d.ba || '-') + '</div>' +
            '<div class="bc-holder">예금주 ' + esc(d.bh || '') + '</div>' +
          '</div>' +
          '<button class="bc-copy-btn" type="button" data-acc="' + esc(d.ba || '') + '" data-html2canvas-ignore="true">계좌번호 복사</button>' +
        '</div>' +
        (d.memo ? '<p class="bc-memo">' + esc(d.memo) + '</p>' : '') +
        '<div class="bc-foot">' +
          '<div>문의처 <b>' + esc(d.co || '') + '</b>' + (d.tel ? ' · ' + esc(d.tel) : '') + '</div>' +
          (telDigits ? '<a class="bc-contact-btn" href="tel:' + esc(telDigits) + '" data-html2canvas-ignore="true">관리업체에 문의하기</a>' : '') +
        '</div>' +
      '</div>';
  }

  function buildBillMessage(d) {
    return '[' + d.co + '] ' + ymLabel(d.ym) + ' 관리비 고지서가 도착했습니다.\n\n' +
      '■ 대상: ' + d.b + ' ' + d.r + '호 ' + d.n + '님\n' +
      '■ 청구금액: ' + won(d.tot) + '원\n' +
      '■ 납부기한: ' + prettyDue(d.due) + '\n' +
      '■ 입금계좌: ' + d.bn + ' ' + d.ba + ' (예금주: ' + d.bh + ')\n\n' +
      '아래 링크를 누르면 모바일 고지서를 바로 확인하실 수 있습니다.\n' +
      buildBillLink(d);
  }

  /* ============================================================
     6. UI 헬퍼 — 토스트 · 모달 · 복사 · 다운로드
     ============================================================ */
  function showToast(msg, type) {
    const box = document.getElementById('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, type === 'error' ? 4200 : 2800);
  }

  function openModal(opts) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h3>' + esc(opts.title || '') + '</h3><button class="icon-btn" type="button" data-close-modal aria-label="닫기">✕</button></div>' +
      '<div class="modal-body">' + (opts.bodyHtml || '') + '</div>' +
      (opts.footerHtml ? '<div class="modal-foot">' + opts.footerHtml + '</div>' : '') +
      '</div>';
    document.body.appendChild(wrap);
    wrap.addEventListener('mousedown', function (e) { if (e.target === wrap) closeModal(wrap); });
    wrap.querySelectorAll('[data-close-modal]').forEach(function (b) { b.addEventListener('click', function () { closeModal(wrap); }); });
    document.body.classList.add('modal-open');
    document.addEventListener('keydown', onEscClose);
    if (opts.onMount) opts.onMount(wrap);
    return wrap;
  }
  function onEscClose(e) {
    if (e.key !== 'Escape') return;
    const list = document.querySelectorAll('.modal-backdrop');
    if (!list.length) { document.removeEventListener('keydown', onEscClose); return; }
    closeModal(list[list.length - 1]);
  }
  function closeModal(wrap) {
    if (!wrap || !wrap.parentNode) return;
    wrap.remove();
    if (!document.querySelector('.modal-backdrop')) {
      document.body.classList.remove('modal-open');
      document.removeEventListener('keydown', onEscClose);
    }
  }
  function confirmModal(o) {
    return new Promise(function (resolve) {
      const wrap = openModal({
        title: o.title || '확인',
        size: 'sm',
        bodyHtml: '<p class="confirm-msg">' + (o.message || '') + '</p>',
        footerHtml: '<button class="btn ghost" type="button" data-cancel>' + esc(o.cancelText || '취소') + '</button>' +
          '<button class="btn ' + (o.danger ? 'danger' : 'primary') + '" type="button" data-ok>' + esc(o.okText || '확인') + '</button>'
      });
      wrap.querySelector('[data-cancel]').addEventListener('click', function () { closeModal(wrap); resolve(false); });
      wrap.querySelector('[data-ok]').addEventListener('click', function () { closeModal(wrap); resolve(true); });
    });
  }

  function copyText(text, okMsg) {
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) showToast(okMsg || '복사되었습니다.', 'success');
      else showToast('복사에 실패했습니다. 직접 선택해 복사해 주세요.', 'error');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { showToast(okMsg || '복사되었습니다.', 'success'); }, fallback);
    } else {
      fallback();
    }
  }

  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function printBillHTML(payload) {
    let pa = document.getElementById('printArea');
    if (!pa) { pa = document.createElement('div'); pa.id = 'printArea'; document.body.appendChild(pa); }
    pa.innerHTML = '<div class="bill-card">' + billCardInner(payload) + '</div>';
    window.print();
  }

  function saveBillPng(payload) {
    if (!window.html2canvas) { showToast('이미지 저장 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const el = document.getElementById('previewBillCard');
    if (!el) return;
    showToast('고지서 이미지를 만드는 중...');
    window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false }).then(function (canvas) {
      canvas.toBlob(function (blob) {
        if (!blob) { showToast('이미지 저장에 실패했습니다.', 'error'); return; }
        const name = '스마트고지서_' + payload.b + '_' + payload.r + '호_' + payload.ym + '.png';
        downloadBlob(blob, name);
        showToast('고지서 PNG 이미지를 저장했습니다. (' + name + ')', 'success');
      }, 'image/png');
    }).catch(function (err) {
      console.error(err);
      showToast('이미지 저장 중 오류: ' + (err && err.message ? err.message : err), 'error');
    });
  }

  /* ============================================================
     7. 라우터 · 초기화
     ============================================================ */
  const ui = {
    tab: 'dashboard',
    tenantBuilding: 'all',
    tenantSearch: '',
    tenantShowMoved: false,
    billYm: currentYm(),
    billBuilding: 'all'
  };

  let libsReady = false;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('스크립트 로드 실패: ' + src)); };
      document.head.appendChild(s);
    });
  }

  function boot() {
    const params = new URLSearchParams(location.search);
    const billParam = params.get('bill');
    if (billParam) { bootTenantMode(billParam); return; }
    bootAdmin();
  }

  function bootAdmin() {
    const first = !loadState();
    if (first) { state = buildSampleState(); save(); }

    if (!state.buildings.some(function (b) { return b.id === ui.billBuilding; })) {
      ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
    }
    const created = ensureBillsForMonth(currentYm());
    if (created) save();

    // 무거운 라이브러리(엑셀·이미지 캡처)는 관리자 화면에서만 동적 로드
    Promise.all([loadScript('vendor/xlsx.full.min.js'), loadScript('vendor/html2canvas.min.js')])
      .then(function () { libsReady = true; })
      .catch(function (err) {
        console.warn(err);
        showToast('일부 기능 모듈을 불러오지 못했습니다. 새로고침해 주세요.', 'error');
      });

    const today = new Date();
    const chip = document.getElementById('todayChip');
    if (chip) chip.textContent = fmtDate(today) + ' (' + WD[today.getDay()] + ')';

    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.dataset.tab); });
    });
    const view = document.getElementById('view');
    view.addEventListener('click', onViewClick);
    view.addEventListener('change', onViewChange);
    view.addEventListener('input', onViewInput);

    render();
  }

  function switchTab(tab) {
    ui.tab = tab;
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* noop */ }
  }

  const PAGE_TITLE = {
    dashboard: '대시보드',
    tenants: '세입자 · 호실 관리',
    billing: '관리비 정산 · 수납',
    excel: '엑셀 가져오기 · 백업',
    settings: '업체 설정'
  };

  function render() {
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === ui.tab);
    });
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = PAGE_TITLE[ui.tab] || '';
    const chip = document.getElementById('companyChip');
    if (chip) chip.textContent = state.settings.companyName || '업체명 미설정';

    const view = document.getElementById('view');
    if (ui.tab === 'dashboard') {
      view.innerHTML = renderDashboard();
    } else if (ui.tab === 'tenants') {
      view.innerHTML = renderTenants();
    } else if (ui.tab === 'billing') {
      view.innerHTML = renderBilling();
    } else if (ui.tab === 'excel') {
      renderExcelTab();
    } else if (ui.tab === 'settings') {
      view.innerHTML = renderSettings();
    }
  }

  /* ============================================================
     8. 대시보드
     ============================================================ */
  function ddayBadgeHtml(leaseEnd) {
    if (!leaseEnd) return '<span class="badge gray">기한 없음</span>';
    const d = daysBetween(todayYMD(), leaseEnd);
    if (d == null) return '';
    if (d < 0) return '<span class="badge red">만료 ' + (-d) + '일 경과</span>';
    if (d === 0) return '<span class="badge red">D-DAY</span>';
    if (d <= 30) return '<span class="badge ' + (d <= 7 ? 'red' : 'amber') + '">D-' + d + '</span>';
    return '<span class="badge gray">D-' + d + '</span>';
  }

  function renderDashboard() {
    const ym = currentYm();
    const created = ensureBillsForMonth(ym);
    if (created) save();

    const rows = billingRows(ym, 'all');
    let billed = 0, paid = 0;
    rows.forEach(function (r) { billed += billTotal(r.bill); paid += billPaidAmount(r.bill); });
    const unpaid = Math.max(0, billed - paid);
    const rate = billed > 0 ? Math.round((paid / billed) * 1000) / 10 : 0;
    const active = activeTenants();
    const unpaidCnt = rows.filter(function (r) { return r.bill.status !== 'paid' && billTotal(r.bill) > 0; }).length;

    const expiring = state.tenants.filter(function (t) { return t.status !== '퇴실' && t.leaseEnd; })
      .map(function (t) { return { t: t, d: daysBetween(todayYMD(), t.leaseEnd) }; })
      .filter(function (x) { return x.d != null && x.d <= 30; })
      .sort(function (a, b) { return a.d - b.d; });

    const buildingRows = state.buildings.map(function (b) {
      let bl = 0, pd = 0, cnt = 0, up = 0;
      rows.forEach(function (r) {
        if (r.tenant.buildingId !== b.id) return;
        const tot = billTotal(r.bill);
        cnt += 1; bl += tot; pd += billPaidAmount(r.bill);
        if (r.bill.status !== 'paid' && tot > 0) up += 1;
      });
      return { b: b, cnt: cnt, bl: bl, pd: pd, up: up, rate: bl > 0 ? Math.round((pd / bl) * 100) : 0 };
    });

    const unpaidRows = rows.filter(function (r) { return r.bill.status !== 'paid' && billTotal(r.bill) > 0; })
      .sort(function (a, b) {
        const order = { unpaid: 0, partial: 1 };
        const oa = order[a.bill.status] == null ? 2 : order[a.bill.status];
        const ob = order[b.bill.status] == null ? 2 : order[b.bill.status];
        if (oa !== ob) return oa - ob;
        return billTotal(b.bill) - billTotal(a.bill);
      });

    let html = '' +
      '<div class="page-head">' +
        '<div><h2>' + esc(state.settings.companyName || '관리업체') + ' · ' + ymLabel(ym) + ' 관리비 현황</h2>' +
        '<p class="sub">청구·수납 현황을 한눈에 보고, 수납이 필요한 세대에 스마트 고지서를 바로 보내세요.</p></div>' +
        '<div class="head-actions">' +
          '<button class="btn" data-action="goto-tab" data-tab="excel">📥 세입자 엑셀 가져오기</button>' +
          '<button class="btn primary" data-action="goto-tab" data-tab="billing">🧾 관리비 정산 · 고지서 발송</button>' +
        '</div>' +
      '</div>';

    if (state.tenants.length === 0) {
      html += '<div class="card empty-big">' +
        '<div class="empty-ico">🏢</div>' +
        '<h3>아직 등록된 세대가 없습니다</h3>' +
        '<p>가상의 샘플 데이터로 바로 체험하거나, 기존 세입자 엑셀 리스트를 올려 시작하세요.</p>' +
        '<div class="btn-row">' +
          '<button class="btn primary" data-action="load-sample">✨ 샘플 데이터 불러오기</button>' +
          '<button class="btn" data-action="goto-tab" data-tab="excel">📥 엑셀로 세입자 가져오기</button>' +
          '<button class="btn" data-action="open-add-tenant">＋ 세입자 직접 추가</button>' +
        '</div></div>';
      return html;
    }

    html += '<div class="kpi-grid">' +
      '<div class="kpi"><div class="kpi-top"><span class="kpi-label">총 관리 세대</span><span class="kpi-ico navy">🏠</span></div>' +
        '<div class="kpi-value">' + active.length + '<small>세대</small></div>' +
        '<div class="kpi-sub">건물 ' + state.buildings.length + '동 · 퇴실 ' + (state.tenants.length - active.length) + '세대</div></div>' +
      '<div class="kpi"><div class="kpi-top"><span class="kpi-label">이번 달 총 청구액</span><span class="kpi-ico blue">₩</span></div>' +
        '<div class="kpi-value">' + won(billed) + '<small>원</small></div>' +
        '<div class="kpi-sub">' + ymLabel(ym) + ' · ' + rows.length + '세대 청구</div></div>' +
      '<div class="kpi"><div class="kpi-top"><span class="kpi-label">수납 완료액</span><span class="kpi-ico green">✓</span></div>' +
        '<div class="kpi-value green">' + won(paid) + '<small>원</small></div>' +
        '<div class="kpi-sub">완납 ' + (rows.length - unpaidCnt) + '세대 · 부분납 포함</div></div>' +
      '<div class="kpi"><div class="kpi-top"><span class="kpi-label">미납액</span><span class="kpi-ico red">!</span></div>' +
        '<div class="kpi-value red">' + won(unpaid) + '<small>원</small></div>' +
        '<div class="kpi-sub">미납·부분납 ' + unpaidCnt + '세대</div></div>' +
      '<div class="kpi"><div class="kpi-top"><span class="kpi-label">수납률</span><span class="kpi-ico blue">%</span></div>' +
        '<div class="kpi-value">' + rate + '<small>%</small></div>' +
        '<div class="progress ' + (rate >= 90 ? 'green' : '') + '"><i style="width:' + Math.min(100, rate) + '%"></i></div>' +
        '<div class="kpi-sub">' + ymLabel(ym) + ' 기준</div></div>' +
    '</div>';

    html += '<div class="dash-grid">' +
      '<div class="dash-col">' +
        '<div class="card">' +
          '<div class="card-head"><div><h3>건물별 수납 현황</h3><p class="sub">' + ymLabel(ym) + ' 기준 · 건물을 누르면 해당 건물 정산 화면으로 이동합니다.</p></div>' +
            '<button class="btn sm" data-action="goto-tab" data-tab="billing">정산 화면 열기 →</button></div>' +
          (buildingRows.length ? buildingRows.map(function (r) {
            return '<div class="bld-stat">' +
              '<div class="bld-stat-top"><div><b>' + esc(r.b.name) + '</b><span class="muted small"> · ' + r.cnt + '세대</span></div>' +
                '<div class="bld-stat-amt"><b>' + won(r.pd) + '원</b> / ' + won(r.bl) + '원 <span class="rate-chip ' + (r.rate >= 90 ? 'good' : r.rate >= 70 ? 'mid' : 'low') + '">' + r.rate + '%</span></div></div>' +
              '<div class="progress ' + (r.rate >= 90 ? 'green' : '') + '"><i style="width:' + Math.min(100, r.rate) + '%"></i></div>' +
              '<div class="bld-stat-sub"><span>미납 ' + r.up + '세대</span><button class="link-btn" data-action="goto-billing" data-building="' + r.b.id + '">정산하기 →</button></div>' +
            '</div>';
          }).join('') : '<div class="empty-inline">등록된 건물이 없습니다.</div>') +
        '</div>' +
        '<div class="card">' +
          '<div class="card-head"><div><h3>수납이 필요한 세대</h3><p class="sub">미납·부분납 ' + unpaidRows.length + '세대 · 고지서를 다시 보내거나 링크를 복사하세요.</p></div></div>' +
          (unpaidRows.length ? unpaidRows.map(function (r) {
            const t = r.tenant, b = r.bill;
            const tot = billTotal(b), pd = billPaidAmount(b);
            return '<div class="pay-row">' +
              '<div class="pay-who"><b>' + esc(buildingName(t.buildingId)) + ' ' + esc(t.room) + '호</b><span>' + esc(t.name) + '</span></div>' +
              '<div class="pay-amt"><span class="badge ' + (b.status === 'partial' ? 'amber' : 'red') + '">' + STATUS_LABEL[b.status] + '</span>' +
                '<b>' + won(tot - pd) + '원</b>' + (b.status === 'partial' ? '<small>' + won(pd) + ' / ' + won(tot) + '원 수납</small>' : '') + '</div>' +
              '<div class="pay-actions">' +
                '<button class="btn sm" data-action="preview-bill" data-tid="' + t.id + '" data-ym="' + ym + '">고지서</button>' +
                '<button class="btn sm ghost" data-action="copy-link" data-tid="' + t.id + '" data-ym="' + ym + '">링크 복사</button>' +
              '</div>' +
            '</div>';
          }).join('') : '<div class="empty-inline">🎉 이번 달 관리비가 모두 수납되었습니다.</div>') +
        '</div>' +
      '</div>' +

      '<div class="dash-col">' +
        '<div class="card">' +
          '<div class="card-head"><div><h3>계약 만료 임박</h3><p class="sub">앞으로 30일 이내 만료·이미 만료된 계약 ' + expiring.length + '세대</p></div>' +
            '<span class="pill amber">D-30 알림</span></div>' +
          (expiring.length ? expiring.map(function (x) {
            const t = x.t;
            const dd = x.d < 0 ? '<span class="dday red">만료 ' + (-x.d) + '일</span>' : x.d === 0 ? '<span class="dday red">D-DAY</span>' : '<span class="dday ' + (x.d <= 7 ? 'red' : 'amber') + '">D-' + x.d + '</span>';
            return '<div class="exp-row">' +
              '<div class="exp-dday">' + dd + '<small>' + esc(t.leaseEnd) + '</small></div>' +
              '<div class="exp-info"><b>' + esc(buildingName(t.buildingId)) + ' ' + esc(t.room) + '호</b><span>' + esc(t.name) + ' · ' + esc(t.phone || '연락처 없음') + '</span></div>' +
              '<button class="btn sm ghost" data-action="edit-tenant" data-id="' + t.id + '">보기</button>' +
            '</div>';
          }).join('') : '<div class="empty-inline">30일 이내 만료되는 계약이 없습니다.</div>') +
        '</div>' +

        '<div class="card promo-card">' +
          '<span class="promo-badge">핵심 기능</span>' +
          '<h3>종이 고지서, 이제 카톡·문자 링크로 보내세요</h3>' +
          '<p>세대별 고지서를 링크 하나로 복사해 카톡·문자로 보내면 세입자는 폰에서 모바일 고지서를 바로 확인합니다. 이미지(PNG)·인쇄(PDF) 저장도 지원하고, 서버 비용은 0원입니다.</p>' +
          '<button class="btn" data-action="goto-tab" data-tab="billing">관리비 정산에서 고지서 발송하기 →</button>' +
        '</div>' +
      '</div>' +
    '</div>';

    return html;
  }

  /* ============================================================
     9. 세입자 · 호실 관리
     ============================================================ */
  function renderTenants() {
    const tabs = ['<button class="btab ' + (ui.tenantBuilding === 'all' ? 'active' : '') + '" data-action="filter-building" data-building="all">전체 <span>' + state.tenants.length + '</span></button>']
      .concat(state.buildings.map(function (b) {
        const cnt = state.tenants.filter(function (t) { return t.buildingId === b.id; }).length;
        return '<button class="btab ' + (ui.tenantBuilding === b.id ? 'active' : '') + '" data-action="filter-building" data-building="' + b.id + '">' + esc(b.name) + ' <span>' + cnt + '</span></button>';
      }))
      .concat(['<button class="btab add" data-action="manage-buildings">＋ 건물 관리</button>'])
      .join('');

    return '' +
      '<div class="page-head">' +
        '<div><h2>세입자 · 호실 관리</h2><p class="sub">건물별 세입자와 호실을 관리합니다. 계약 만료 30일 이내 세대는 D-day 배지로 표시됩니다.</p></div>' +
      '</div>' +
      '<div class="btabs">' + tabs + '</div>' +
      '<div class="toolbar">' +
        '<div class="search-box">' +
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
          '<input id="tenantSearch" class="input" placeholder="호수 · 이름 · 연락처 검색" value="' + esc(ui.tenantSearch) + '">' +
        '</div>' +
        '<label class="check"><input type="checkbox" id="showMoved"' + (ui.tenantShowMoved ? ' checked' : '') + '> 퇴실 세대 포함</label>' +
        '<span class="toolbar-spacer"></span>' +
        '<button class="btn ghost" data-action="download-template">📄 샘플 엑셀 양식</button>' +
        '<button class="btn" data-action="goto-tab" data-tab="excel">📥 엑셀 가져오기</button>' +
        '<button class="btn primary" data-action="open-add-tenant">＋ 세입자 추가</button>' +
      '</div>' +
      '<div class="card table-card"><div id="tenantTableWrap">' + renderTenantTableHTML() + '</div></div>';
  }

  function renderTenantTableHTML() {
    if (state.tenants.length === 0) {
      return '<div class="empty-big">' +
        '<div class="empty-ico">👥</div><h3>아직 등록된 세입자가 없습니다</h3>' +
        '<p>기존에 쓰던 세입자 리스트 엑셀을 그대로 가져오거나 직접 추가해 보세요.</p>' +
        '<div class="btn-row">' +
          '<button class="btn primary" data-action="goto-tab" data-tab="excel">📥 엑셀로 세입자 가져오기</button>' +
          '<button class="btn" data-action="load-sample">✨ 샘플 데이터 불러오기</button>' +
          '<button class="btn" data-action="open-add-tenant">＋ 세입자 추가</button>' +
        '</div></div>';
    }

    let list = state.tenants.filter(function (t) { return ui.tenantBuilding === 'all' || t.buildingId === ui.tenantBuilding; });
    if (!ui.tenantShowMoved) list = list.filter(function (t) { return t.status !== '퇴실'; });
    const q = String(ui.tenantSearch || '').trim().toLowerCase();
    if (q) {
      list = list.filter(function (t) {
        return [t.room, t.name, t.phone, buildingName(t.buildingId)].some(function (v) {
          return String(v || '').toLowerCase().indexOf(q) >= 0;
        });
      });
    }
    list = sortedTenants(list);

    if (list.length === 0) {
      return '<div class="empty-big"><div class="empty-ico">🔍</div><h3>조건에 맞는 세대가 없습니다</h3><p>검색어나 건물 필터를 바꿔 보세요. 퇴실 세대는 ‘퇴실 세대 포함’을 켜야 보입니다.</p></div>';
    }

    const rows = list.map(function (t) {
      const moved = t.status === '퇴실';
      return '<tr class="' + (moved ? 'muted-row' : '') + '" data-tenant-row="' + t.id + '">' +
        '<td>' + esc(buildingName(t.buildingId)) + '</td>' +
        '<td class="room-no">' + esc(t.room) + '호</td>' +
        '<td><b>' + esc(t.name) + '</b>' + (moved ? ' <span class="badge gray">퇴실</span>' : '') + '</td>' +
        '<td>' + esc(t.phone || '-') + '</td>' +
        '<td class="num">' + won(t.deposit) + ' / ' + won(t.rent) + '</td>' +
        '<td class="num">' + won(t.baseFee) + '</td>' +
        '<td><div class="lease-cell"><span class="dates">' + esc(t.leaseStart || '-') + ' ~ ' + esc(t.leaseEnd || '-') + '</span>' + ddayBadgeHtml(t.leaseEnd) + '</div></td>' +
        '<td>' + (moved ? '<span class="badge gray">퇴실</span>' : '<span class="badge green">입주</span>') + '</td>' +
        '<td class="actions-cell">' +
          '<button class="btn sm" data-action="edit-tenant" data-id="' + t.id + '">수정</button>' +
          '<button class="btn sm ghost" data-action="moveout-tenant" data-id="' + t.id + '">' + (moved ? '복귀' : '퇴실') + '</button>' +
          '<button class="btn sm danger-ghost" data-action="delete-tenant" data-id="' + t.id + '">삭제</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    return '<div class="table-wrap"><table class="data-table">' +
      '<thead><tr><th>건물</th><th>호수</th><th>세입자</th><th>연락처</th><th class="num">보증금 / 월세</th><th class="num">기본관리비</th><th>계약기간</th><th>상태</th><th>관리</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div class="billing-table-head"><span class="small muted">총 ' + list.length + '세대 표시' + (q ? ' (검색어: ' + esc(ui.tenantSearch) + ')' : '') + '</span>' +
      '<span class="small muted">보증금 / 월세 단위: 원</span></div>';
  }

  function updateTenantTable() {
    const wrap = document.getElementById('tenantTableWrap');
    if (wrap) wrap.innerHTML = renderTenantTableHTML();
  }

  function openTenantModal(id) {
    const t = id ? state.tenants.find(function (x) { return x.id === id; }) : null;
    if (state.buildings.length === 0) {
      showToast('먼저 건물을 추가해 주세요.', 'error');
      openBuildingModal();
      return;
    }
    const bOpts = state.buildings.map(function (b) {
      return '<option value="' + b.id + '"' + (t && t.buildingId === b.id ? ' selected' : '') + '>' + esc(b.name) + '</option>';
    }).join('');
    const wrap = openModal({
      title: t ? '세입자 정보 수정' : '세입자 추가',
      size: 'md',
      bodyHtml: '<form id="tenantForm" class="form-grid" novalidate>' +
        '<label class="form-field"><span>건물 *</span><select id="tfBuilding" class="input">' + bOpts + '</select></label>' +
        '<label class="form-field"><span>호수 *</span><input id="tfRoom" class="input" value="' + esc(t ? t.room : '') + '" placeholder="예: 101"></label>' +
        '<label class="form-field"><span>세입자명 *</span><input id="tfName" class="input" value="' + esc(t ? t.name : '') + '" placeholder="예: 홍길동"></label>' +
        '<label class="form-field"><span>연락처</span><input id="tfPhone" class="input" value="' + esc(t ? t.phone : '') + '" placeholder="010-0000-0000"></label>' +
        '<label class="form-field"><span>보증금 (원)</span><input id="tfDeposit" class="input" type="number" min="0" step="100000" value="' + (t ? t.deposit : '') + '"></label>' +
        '<label class="form-field"><span>월세 (원)</span><input id="tfRent" class="input" type="number" min="0" step="10000" value="' + (t ? t.rent : '') + '"></label>' +
        '<label class="form-field"><span>기본관리비 (월, 원)</span><input id="tfBaseFee" class="input" type="number" min="0" step="1000" value="' + (t ? t.baseFee : '') + '" placeholder="예: 60000"></label>' +
        '<label class="form-field"><span>상태</span><select id="tfStatus" class="input">' +
          '<option value="입주"' + (!t || t.status !== '퇴실' ? ' selected' : '') + '>입주</option>' +
          '<option value="퇴실"' + (t && t.status === '퇴실' ? ' selected' : '') + '>퇴실</option>' +
        '</select></label>' +
        '<label class="form-field"><span>계약 시작일</span><input id="tfLeaseStart" class="input" type="date" value="' + esc(t ? t.leaseStart : '') + '"></label>' +
        '<label class="form-field"><span>계약 종료일</span><input id="tfLeaseEnd" class="input" type="date" value="' + esc(t ? t.leaseEnd : '') + '"></label>' +
        '<label class="form-field span2"><span>메모</span><input id="tfMemo" class="input" value="' + esc(t ? t.memo : '') + '" placeholder="예: 주차 1대, 반려동물 없음"></label>' +
        '<div class="form-error span2" id="tfError" hidden></div>' +
      '</form>',
      footerHtml: '<button class="btn ghost" type="button" data-close-modal>취소</button>' +
        '<button class="btn primary" type="button" id="tfSave">' + (t ? '수정 저장' : '세입자 추가') + '</button>'
    });
    const q = function (sel) { return wrap.querySelector(sel); };
    const submit = function () {
      const data = {
        buildingId: q('#tfBuilding').value,
        room: q('#tfRoom').value.trim().replace(/호$/, '').trim(),
        name: q('#tfName').value.trim(),
        phone: q('#tfPhone').value.trim(),
        deposit: Math.max(0, Math.round(Number(q('#tfDeposit').value) || 0)),
        rent: Math.max(0, Math.round(Number(q('#tfRent').value) || 0)),
        baseFee: Math.max(0, Math.round(Number(q('#tfBaseFee').value) || 0)),
        status: q('#tfStatus').value === '퇴실' ? '퇴실' : '입주',
        leaseStart: q('#tfLeaseStart').value,
        leaseEnd: q('#tfLeaseEnd').value,
        memo: q('#tfMemo').value.trim()
      };
      const problems = [];
      if (!data.buildingId) problems.push('건물을 선택해 주세요.');
      if (!data.room) problems.push('호수를 입력해 주세요.');
      if (!data.name) problems.push('세입자명을 입력해 주세요.');
      if (data.leaseStart && data.leaseEnd && data.leaseStart > data.leaseEnd) problems.push('계약 종료일이 시작일보다 빠릅니다.');
      const dup = state.tenants.find(function (x) { return x.id !== id && x.buildingId === data.buildingId && x.room === data.room; });
      if (dup) problems.push(buildingName(data.buildingId) + ' ' + data.room + '호에는 이미 ' + dup.name + ' 세입자가 등록되어 있습니다.');
      const errBox = q('#tfError');
      if (problems.length) { errBox.hidden = false; errBox.textContent = problems.join(' '); return; }
      if (t) {
        Object.assign(t, data);
      } else {
        state.tenants.push(Object.assign({ id: uid('t') }, data));
      }
      if (data.status !== '퇴실') ensureBillsForMonth(currentYm());
      save();
      closeModal(wrap);
      render();
      showToast(t ? '세입자 정보를 수정했습니다.' : '세입자를 추가했습니다.', 'success');
    };
    q('#tfSave').addEventListener('click', submit);
    q('#tenantForm').addEventListener('submit', function (e) { e.preventDefault(); submit(); });
    setTimeout(function () { try { q('#tfRoom').focus(); } catch (e) { /* noop */ } }, 40);
  }

  function askDeleteTenant(id) {
    const t = state.tenants.find(function (x) { return x.id === id; });
    if (!t) return;
    confirmModal({
      title: '세입자 삭제',
      message: '<b>' + esc(buildingName(t.buildingId)) + ' ' + esc(t.room) + '호 ' + esc(t.name) + '</b> 세입자를 삭제할까요?<br>이 세대의 모든 월 청구 기록도 함께 삭제되며 되돌릴 수 없습니다.' +
        '<br><span class="muted">잠시 나간 세대라면 ‘퇴실’ 처리를 권장합니다.</span>',
      okText: '삭제',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      state.tenants = state.tenants.filter(function (x) { return x.id !== id; });
      Object.keys(state.bills).forEach(function (k) {
        if (k.split('|')[1] === id) delete state.bills[k];
      });
      save(); render();
      showToast('세입자를 삭제했습니다.');
    });
  }

  function toggleMoveout(id) {
    const t = state.tenants.find(function (x) { return x.id === id; });
    if (!t) return;
    if (t.status === '퇴실') {
      t.status = '입주';
      ensureBillsForMonth(currentYm());
      save(); render();
      showToast('입주 상태로 복귀했습니다.', 'success');
      return;
    }
    confirmModal({
      title: '퇴실 처리',
      message: '<b>' + esc(buildingName(t.buildingId)) + ' ' + esc(t.room) + '호 ' + esc(t.name) + '</b> 세입자를 퇴실 처리할까요?<br>기본 목록에서 숨겨지고 다음 달부터 청구서가 자동 생성되지 않습니다. (지난 청구 기록은 유지)',
      okText: '퇴실 처리'
    }).then(function (ok) {
      if (!ok) return;
      t.status = '퇴실';
      save(); render();
      showToast('퇴실 처리했습니다.');
    });
  }

  function openBuildingModal() {
    const wrap = openModal({
      title: '건물 관리',
      size: 'md',
      bodyHtml: '<p class="sub" style="margin-bottom:12px">건물 이름을 바꾸거나 새 건물을 추가합니다. 세입자가 있는 건물은 삭제할 수 없습니다.</p>' +
        '<div id="bldList"></div>' +
        '<div class="new-bld"><h4>새 건물 추가</h4>' +
          '<div class="new-bld-row">' +
            '<input id="newBldName" class="input" placeholder="건물명 (예: 해오름빌)">' +
            '<input id="newBldAddr" class="input" placeholder="주소 (선택)">' +
            '<button class="btn primary" type="button" id="newBldAdd">추가</button>' +
          '</div></div>',
      footerHtml: '<button class="btn ghost" type="button" data-close-modal>닫기</button>'
    });

    const renderList = function () {
      const el = wrap.querySelector('#bldList');
      if (!state.buildings.length) { el.innerHTML = '<p class="muted small">등록된 건물이 없습니다.</p>'; return; }
      el.innerHTML = state.buildings.map(function (b) {
        const cnt = state.tenants.filter(function (t) { return t.buildingId === b.id; }).length;
        return '<div class="bld-row" data-bid="' + b.id + '">' +
          '<input class="input bld-name" value="' + esc(b.name) + '" placeholder="건물명">' +
          '<input class="input bld-addr" value="' + esc(b.address || '') + '" placeholder="주소 (선택)">' +
          '<span class="bld-count">' + cnt + '세대</span>' +
          '<button class="btn sm" type="button" data-bld-save="' + b.id + '">저장</button>' +
          '<button class="btn sm danger-ghost" type="button" data-bld-del="' + b.id + '">삭제</button>' +
        '</div>';
      }).join('');
    };
    renderList();

    wrap.addEventListener('click', function (e) {
      const saveBtn = e.target.closest('[data-bld-save]');
      if (saveBtn) {
        const row = saveBtn.closest('.bld-row');
        const name = row.querySelector('.bld-name').value.trim();
        const addr = row.querySelector('.bld-addr').value.trim();
        if (!name) { showToast('건물명을 입력해 주세요.', 'error'); return; }
        const b = buildingById(saveBtn.dataset.bldSave);
        if (!b) return;
        b.name = name; b.address = addr;
        save(); render();
        showToast('건물 정보를 저장했습니다.', 'success');
        return;
      }
      const delBtn = e.target.closest('[data-bld-del]');
      if (delBtn) {
        const bid = delBtn.dataset.bldDel;
        const cnt = state.tenants.filter(function (t) { return t.buildingId === bid; }).length;
        if (cnt > 0) { showToast('세입자 ' + cnt + '명이 있어 삭제할 수 없습니다. 먼저 세입자를 이동·삭제해 주세요.', 'error'); return; }
        confirmModal({ title: '건물 삭제', message: '<b>' + esc(buildingName(bid)) + '</b> 건물을 삭제할까요?', okText: '삭제', danger: true }).then(function (ok) {
          if (!ok) return;
          state.buildings = state.buildings.filter(function (b) { return b.id !== bid; });
          if (ui.tenantBuilding === bid) ui.tenantBuilding = 'all';
          if (ui.billBuilding === bid) ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
          save(); render(); renderList();
          showToast('건물을 삭제했습니다.');
        });
      }
    });

    const addBuilding = function () {
      const nameEl = wrap.querySelector('#newBldName');
      const addrEl = wrap.querySelector('#newBldAddr');
      const name = nameEl.value.trim();
      const addr = addrEl.value.trim();
      if (!name) { showToast('건물명을 입력해 주세요.', 'error'); return; }
      if (state.buildings.some(function (b) { return b.name === name; })) { showToast('같은 이름의 건물이 이미 있습니다.', 'error'); return; }
      state.buildings.push({ id: uid('b'), name: name, address: addr });
      nameEl.value = ''; addrEl.value = '';
      save(); renderList(); render();
      showToast('건물을 추가했습니다.', 'success');
    };
    wrap.querySelector('#newBldAdd').addEventListener('click', addBuilding);
    wrap.querySelector('#newBldName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addBuilding(); } });
  }

  /* ============================================================
     10. 관리비 정산 · 수납
     ============================================================ */
  function allocTargets(ym, bid) {
    return state.tenants.filter(function (t) {
      return t.buildingId === bid && t.status !== '퇴실' && state.bills[billKey(ym, t.id)];
    });
  }

  function allocPreviewText(total, units) {
    const v = Number(total) || 0;
    if (v <= 0 || !units) return '총액 입력 시 자동 계산';
    const base = Math.floor(v / units);
    const rem = v - base * units;
    return '세대당 ' + won(base) + '원' + (units > 1 ? (rem ? ' (잔액 ' + rem + '원은 앞 호실에 1원씩)' : ' (균등)') : '');
  }

  function renderBilling() {
    if (!ui.billYm) ui.billYm = currentYm();
    if (ui.billBuilding !== 'all' && !buildingById(ui.billBuilding)) {
      ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
    }
    const ym = ui.billYm;
    const bid = ui.billBuilding;
    const showBld = bid === 'all';
    const rows = billingRows(ym, bid);
    const stats = summarize(ym, bid);
    const activeCount = activeTenants().length;

    const bOpts = ['<option value="all"' + (bid === 'all' ? ' selected' : '') + '>전체 건물</option>']
      .concat(state.buildings.map(function (b) {
        return '<option value="' + b.id + '"' + (bid === b.id ? ' selected' : '') + '>' + esc(b.name) + '</option>';
      })).join('');

    let allocHtml = '';
    if (bid === 'all') {
      allocHtml = '<div class="card slim alloc-hint">💡 <b>공용 항목 1/N 균등 배분</b>은 건물을 하나 선택하면 사용할 수 있습니다. (예: 해오름빌 공용 수도료 총액 → 8세대에 균등 배분)</div>';
    } else {
      const targets = allocTargets(ym, bid);
      const alloc = state.allocations[billKey(ym, bid)];
      const savedParts = [];
      if (alloc) {
        if (Number(alloc.water) > 0) savedParts.push('수도 ' + won(alloc.water) + '원');
        if (Number(alloc.electric) > 0) savedParts.push('전기 ' + won(alloc.electric) + '원');
        if (Number(alloc.cleaning) > 0) savedParts.push('청소 ' + won(alloc.cleaning) + '원');
      }
      const lastText = alloc && savedParts.length
        ? '마지막 배분: ' + savedParts.join(' · ') + ' (' + targets.length + '세대)'
        : '아직 배분 기록이 없습니다.';
      allocHtml = '<div class="card alloc-card">' +
        '<div class="card-head">' +
          '<div><h3>공용 항목 1/N 균등 배분</h3>' +
          '<p class="sub">건물 전체 공용요금 총액을 <b>입주 ' + targets.length + '세대</b>에 똑같이 나눠 각 호실에 반영합니다. 비워 둔 항목은 기존 값을 그대로 유지합니다.</p></div>' +
          '<span class="pill blue">' + esc(buildingName(bid)) + ' · ' + targets.length + '세대</span>' +
        '</div>' +
        '<div class="alloc-grid">' +
          '<div class="alloc-field"><label>공용 수도료 총액</label>' +
            '<div class="won-input"><input type="number" id="allocWater" class="input" min="0" step="1000" placeholder="예: 240000" value="' + (alloc && Number(alloc.water) > 0 ? Number(alloc.water) : '') + '"><span>원</span></div>' +
            '<small class="alloc-prev" id="prevWater" data-units="' + targets.length + '">' + allocPreviewText(alloc ? alloc.water : 0, targets.length) + '</small>' +
            '<small>→ <b>수도</b> 항목에 배분</small></div>' +
          '<div class="alloc-field"><label>공용 전기료 총액</label>' +
            '<div class="won-input"><input type="number" id="allocElectric" class="input" min="0" step="1000" placeholder="예: 560000" value="' + (alloc && Number(alloc.electric) > 0 ? Number(alloc.electric) : '') + '"><span>원</span></div>' +
            '<small class="alloc-prev" id="prevElectric" data-units="' + targets.length + '">' + allocPreviewText(alloc ? alloc.electric : 0, targets.length) + '</small>' +
            '<small>→ <b>전기</b> 항목에 배분</small></div>' +
          '<div class="alloc-field"><label>청소비 총액</label>' +
            '<div class="won-input"><input type="number" id="allocCleaning" class="input" min="0" step="1000" placeholder="예: 160000" value="' + (alloc && Number(alloc.cleaning) > 0 ? Number(alloc.cleaning) : '') + '"><span>원</span></div>' +
            '<small class="alloc-prev" id="prevCleaning" data-units="' + targets.length + '">' + allocPreviewText(alloc ? alloc.cleaning : 0, targets.length) + '</small>' +
            '<small>→ <b>청소</b> 항목에 배분</small></div>' +
        '</div>' +
        '<div class="alloc-foot">' +
          '<span class="small muted" id="allocLast">' + esc(lastText) + '</span>' +
          '<button class="btn primary" type="button" data-action="apply-allocation"' + (targets.length ? '' : ' disabled') + '>입주 ' + targets.length + '세대에 균등 배분 →</button>' +
        '</div>' +
        (targets.length ? '' : '<p class="small red" style="margin-top:8px">이 달 청구서가 아직 없습니다. 먼저 <b>청구서 일괄 생성</b>을 눌러 주세요.</p>') +
      '</div>';
    }

    let tableHtml = '';
    if (rows.length === 0) {
      tableHtml = '<div class="card empty-card">' +
        '<div class="empty-ico">🧾</div>' +
        '<h3>' + ymLabel(ym) + ' 청구서가 아직 없습니다</h3>' +
        '<p>입주 세대(' + activeCount + '세대)의 기본관리비와 지난달 항목을 기준으로 ' + ymLabel(ym) + ' 청구서를 한 번에 만들 수 있습니다.</p>' +
        '<button class="btn primary lg" type="button" data-action="generate-bills">' + ymLabel(ym) + ' 청구서 일괄 생성 (' + activeCount + '세대)</button>' +
      '</div>';
    } else {
      const sumItems = {};
      ITEMS.forEach(function (it) { sumItems[it.key] = 0; });
      let grand = 0;
      rows.forEach(function (r) {
        ITEMS.forEach(function (it) { sumItems[it.key] += Math.max(0, Number(r.bill.items[it.key]) || 0); });
        grand += billTotal(r.bill);
      });

      const body = rows.map(function (r) {
        const t = r.tenant, b = r.bill;
        const tot = billTotal(b);
        const moved = t.status === '퇴실';
        const st = (b.status === 'paid' || b.status === 'partial') ? b.status : 'unpaid';
        return '<tr data-tid="' + t.id + '" class="' + (moved ? 'muted-row' : '') + '">' +
          (showBld ? '<td>' + esc(buildingName(t.buildingId)) + '</td>' : '') +
          '<td class="room-no">' + esc(t.room) + '호</td>' +
          '<td><b>' + esc(t.name) + '</b>' + (moved ? ' <span class="badge gray">퇴실</span>' : '') + '</td>' +
          ITEMS.map(function (it) {
            return '<td class="num"><input type="number" class="money-input" data-bill-item data-tid="' + t.id + '" data-item="' + it.key + '" min="0" step="1000" value="' + Math.max(0, Number(b.items[it.key]) || 0) + '" aria-label="' + esc(t.name) + ' ' + it.label + '"></td>';
          }).join('') +
          '<td class="num row-total"><b>' + won(tot) + '</b></td>' +
          '<td class="status-cell">' +
            '<button type="button" class="status-btn ' + st + '" data-action="cycle-status" data-tid="' + t.id + '" title="클릭하여 미납 → 완납 → 부분납 순으로 변경">' + STATUS_LABEL[st] + '</button>' +
            (st === 'partial'
              ? '<div class="partial-wrap"><input type="number" class="money-input paid-input" data-bill-paid data-tid="' + t.id + '" min="0" max="' + tot + '" step="1000" value="' + Math.max(0, Number(b.paid) || 0) + '" aria-label="' + esc(t.name) + ' 부분납 금액"><span>원 납부</span></div>'
              : '') +
          '</td>' +
          '<td class="action-cell actions-cell">' +
            '<button type="button" class="btn sm primary" data-action="preview-bill" data-tid="' + t.id + '" data-ym="' + ym + '">고지서</button>' +
            '<button type="button" class="btn sm ghost" data-action="copy-link" data-tid="' + t.id + '" data-ym="' + ym + '">링크 복사</button>' +
          '</td>' +
        '</tr>';
      }).join('');

      tableHtml = '<div class="card table-card">' +
        '<div class="billing-table-head">' +
          '<div><h3>세대별 부과 내역 <span class="muted small" style="font-weight:600">· ' + ymLabel(ym) + ' · ' + rows.length + '세대</span></h3></div>' +
          '<span class="small muted">금액은 칸을 눌러 직접 수정 · 납부 상태 버튼을 누르면 미납 → 완납 → 부분납 순으로 바뀝니다</span>' +
        '</div>' +
        '<div class="table-wrap"><table class="data-table bill-table">' +
          '<thead><tr>' + (showBld ? '<th>건물</th>' : '') + '<th>호수</th><th>세입자</th>' +
            ITEMS.map(function (it) { return '<th class="num">' + it.label + '</th>'; }).join('') +
            '<th class="num">합계</th><th>납부 상태</th><th>고지서</th></tr></thead>' +
          '<tbody>' + body + '</tbody>' +
          '<tfoot id="billFoot"><tr class="total-row"><td colspan="' + (showBld ? 4 : 3) + '">합계</td>' +
            ITEMS.map(function (it) { return '<td class="num" id="ft-' + it.key + '">' + won(sumItems[it.key]) + '</td>'; }).join('') +
            '<td class="num" id="ft-total"><b>' + won(grand) + '</b></td><td colspan="2"></td></tr></tfoot>' +
        '</table></div>' +
      '</div>';
    }

    return '' +
      '<div class="page-head">' +
        '<div><h2>관리비 정산 · 수납</h2><p class="sub">공용비 1/N 배분, 호실별 항목 수정, 납부 상태 관리, 스마트 고지서 발송까지 한 화면에서 처리합니다.</p></div>' +
        '<div class="head-actions">' +
          '<button class="btn primary" type="button" data-action="generate-bills">🧾 청구서 일괄 생성</button>' +
        '</div>' +
      '</div>' +
      '<div class="filter-bar card">' +
        '<label class="field-inline">청구 월<input type="month" id="billYm" class="input" value="' + esc(ym) + '"></label>' +
        '<label class="field-inline">건물<select id="billBuilding" class="input">' + bOpts + '</select></label>' +
        '<div class="filter-note">기본 납부기한: ' + esc(prettyDue(dueDateFor(ym))) + ' · ' + esc(state.settings.companyName || '') + '</div>' +
      '</div>' +
      '<div class="stat-strip" id="billingStats">' + billingStatsHTML() + '</div>' +
      allocHtml +
      tableHtml;
  }

  function billingStatsHTML() {
    const s = summarize(ui.billYm, ui.billBuilding);
    return '<div class="stat-strip-inner">' +
      '<div class="mini-stat"><span>총 청구액</span><b>' + won(s.billed) + '<small>원</small></b><small class="muted">' + s.count + '세대</small></div>' +
      '<div class="mini-stat"><span>수납 완료액</span><b class="green">' + won(s.paid) + '<small>원</small></b><small class="muted">완납·부분납 포함</small></div>' +
      '<div class="mini-stat"><span>미납액</span><b class="red">' + won(s.unpaid) + '<small>원</small></b><small class="muted">미납·부분납 ' + s.unpaidCnt + '세대</small></div>' +
      '<div class="mini-stat"><span>수납률</span><b>' + s.rate + '<small>%</small></b><div class="progress sm ' + (s.rate >= 90 ? 'green' : '') + '"><i style="width:' + Math.min(100, s.rate) + '%"></i></div></div>' +
      '<div class="mini-stat"><span>납부기한</span><b style="font-size:16px">' + esc(prettyDue(dueDateFor(ui.billYm))) + '</b><small class="muted">' + ymLabel(ui.billYm) + '</small></div>' +
    '</div>';
  }

  function refreshBillingSummary() {
    const strip = document.getElementById('billingStats');
    if (strip) strip.innerHTML = billingStatsHTML();
    const foot = document.getElementById('billFoot');
    if (!foot) return;
    const ym = ui.billYm, showBld = ui.billBuilding === 'all';
    const rows = billingRows(ym, ui.billBuilding);
    const sumItems = {};
    ITEMS.forEach(function (it) { sumItems[it.key] = 0; });
    let grand = 0;
    rows.forEach(function (r) {
      ITEMS.forEach(function (it) { sumItems[it.key] += Math.max(0, Number(r.bill.items[it.key]) || 0); });
      grand += billTotal(r.bill);
    });
    ITEMS.forEach(function (it) {
      const td = document.getElementById('ft-' + it.key);
      if (td) td.textContent = won(sumItems[it.key]);
    });
    const gt = document.getElementById('ft-total');
    if (gt) gt.innerHTML = '<b>' + won(grand) + '</b>';
  }

  function refreshBillingRow(tid) {
    const bill = getBill(ui.billYm, tid);
    const tr = document.querySelector('tr[data-tid="' + tid + '"]');
    if (!bill || !tr) return;
    const tot = billTotal(bill);
    const totalCell = tr.querySelector('.row-total b');
    if (totalCell) totalCell.textContent = won(tot);
    const paidInput = tr.querySelector('[data-bill-paid]');
    if (paidInput) paidInput.setAttribute('max', String(tot));
  }

  function cycleStatus(tid) {
    const bill = getBill(ui.billYm, tid);
    if (!bill) return;
    const order = ['unpaid', 'paid', 'partial'];
    const next = order[(order.indexOf(bill.status) + 1) % 3];
    bill.status = next;
    const tot = billTotal(bill);
    if (next === 'partial') {
      bill.paid = Math.min(Math.max(0, Number(bill.paid) || 0) || Math.floor(tot / 2 / 1000) * 1000, tot);
    } else {
      bill.paid = 0;
    }
    save();
    render();
    showToast('납부 상태: ' + STATUS_LABEL[next] + (next === 'partial' ? ' (' + won(bill.paid) + '원 납부)' : ''), next === 'paid' ? 'success' : undefined);
  }

  function generateBills() {
    const ym = ui.billYm || currentYm();
    const n = ensureBillsForMonth(ym);
    if (n > 0) {
      save();
      showToast(ymLabel(ym) + ' 청구서 ' + n + '세대분을 생성했습니다.', 'success');
    } else {
      showToast(ymLabel(ym) + ' 청구서가 모든 입주 세대에 대해 이미 생성되어 있습니다.');
    }
    render();
  }

  function applyAllocation() {
    const ym = ui.billYm, bid = ui.billBuilding;
    if (!bid || bid === 'all') { showToast('건물을 먼저 선택해 주세요.', 'error'); return; }
    const targets = allocTargets(ym, bid);
    if (!targets.length) { showToast('이 건물에 청구서가 있는 입주 세대가 없습니다. 먼저 청구서를 생성해 주세요.', 'error'); return; }
    const getVal = function (id) { const el = document.getElementById(id); return Math.max(0, Math.round(Number(el && el.value) || 0)); };
    const water = getVal('allocWater'), electric = getVal('allocElectric'), cleaning = getVal('allocCleaning');
    if (!water && !electric && !cleaning) { showToast('배분할 공용 항목 총액을 하나 이상 입력해 주세요.', 'error'); return; }

    // 호수 순 정렬 후 나머지는 앞 호실부터 1원씩
    const ordered = targets.slice().sort(function (a, b) {
      const ka = String(a.room).padStart(8, '0'), kb = String(b.room).padStart(8, '0');
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    const fields = [['water', water, '수도'], ['electric', electric, '전기'], ['cleaning', cleaning, '청소']];
    const applied = [];
    fields.forEach(function (f) {
      const key = f[0], total = f[1], label = f[2];
      if (!total) return;
      const n = ordered.length;
      const base = Math.floor(total / n);
      let rem = total - base * n;
      ordered.forEach(function (t, i) {
        const bill = state.bills[billKey(ym, t.id)];
        if (!bill) return;
        bill.items[key] = base + (i < rem ? 1 : 0);
      });
      applied.push(label + ' ' + won(total) + '원 → 세대당 ' + won(base) + '원' + (rem ? ' (앞 ' + rem + '세대 +1원)' : ''));
    });
    state.allocations[billKey(ym, bid)] = {
      water: water, electric: electric, cleaning: cleaning,
      appliedAt: new Date().toISOString(), units: ordered.length
    };
    save();
    render();
    showToast('균등 배분 완료 · ' + applied.join(' / '), 'success');
  }

  function openBillPreview(tid, ym) {
    const tenant = state.tenants.find(function (t) { return t.id === tid; });
    const bill = getBill(ym, tid);
    if (!tenant || !bill) { showToast('고지서 정보를 찾을 수 없습니다.', 'error'); return; }
    const payload = buildBillPayload(tenant, ym);
    const link = buildBillLink(payload);
    const msg = buildBillMessage(payload);
    const wrap = openModal({
      title: buildingName(tenant.buildingId) + ' ' + tenant.room + '호 · ' + ymLabel(ym) + ' 스마트 고지서',
      size: 'preview-modal',
      bodyHtml: '<div class="preview-layout">' +
        '<div class="preview-phone"><div class="phone-frame"><div class="bill-card" id="previewBillCard">' + billCardInner(payload) + '</div></div></div>' +
        '<aside class="preview-side">' +
          '<h4>스마트 고지서 발송</h4>' +
          '<p class="sub">종이 고지서 대신 세입자 폰에서 바로 열리는 모바일 고지서입니다. 링크 안에 고지서 내용이 압축되어 들어 있어 서버 없이 열립니다.</p>' +
          '<button type="button" class="btn primary block" data-pv="copy">① 카톡·문자용 링크 + 안내 문구 복사</button>' +
          '<button type="button" class="btn block" data-pv="png">② 고지서 이미지(PNG) 저장</button>' +
          '<button type="button" class="btn block" data-pv="print">③ 인쇄 / PDF 저장</button>' +
          '<a class="btn block ghost" href="' + esc(link) + '" target="_blank" rel="noopener">④ 새 탭에서 스마트 고지서 열기 ↗</a>' +
          '<div class="link-box"><label>스마트 고지서 링크</label><textarea id="pvLinkBox" readonly rows="3">' + esc(link) + '</textarea></div>' +
          '<div class="pv-info">' +
            '<b>' + esc(payload.n) + '</b> 님 · ' + esc(payload.b) + ' ' + esc(payload.r) + '호<br>' +
            '청구금액 <b>' + won(payload.tot) + '원</b> · 납부기한 <b>' + esc(prettyDue(payload.due)) + '</b><br>' +
            '연락처: ' + esc(tenant.phone || '미등록') + '<br>' +
            '<span class="muted">※ 링크는 복사한 시점의 금액으로 고정됩니다. 금액을 수정했다면 링크를 다시 복사해 보내세요.</span>' +
          '</div>' +
        '</aside>' +
      '</div>',
      onMount: function (w) {
        w.querySelector('[data-pv="copy"]').addEventListener('click', function () {
          copyText(msg, '카톡·문자용 링크와 안내 문구가 복사되었습니다.');
        });
        w.querySelector('[data-pv="png"]').addEventListener('click', function () { saveBillPng(payload); });
        w.querySelector('[data-pv="print"]').addEventListener('click', function () { printBillHTML(payload); });
        const ta = w.querySelector('#pvLinkBox');
        if (ta) ta.addEventListener('focus', function () { ta.select(); });
      }
    });
    return wrap;
  }

  function copyBillLink(tid, ym) {
    const tenant = state.tenants.find(function (t) { return t.id === tid; });
    const bill = getBill(ym, tid);
    if (!tenant || !bill) { showToast('고지서 정보를 찾을 수 없습니다.', 'error'); return; }
    const payload = buildBillPayload(tenant, ym);
    copyText(buildBillMessage(payload), buildingName(tenant.buildingId) + ' ' + tenant.room + '호 카톡·문자용 링크가 복사되었습니다.');
  }

  /* ============================================================
     11. 엑셀 가져오기 · 내보내기 · 백업
     ============================================================ */
  let importState = null;

  function renderExcelTab() {
    const view = document.getElementById('view');
    view.innerHTML = '' +
      '<div class="page-head">' +
        '<div><h2>엑셀 가져오기 · 내보내기</h2><p class="sub">기존에 쓰던 세입자 리스트(엑셀·CSV)를 그대로 올려 등록하고, 전체 데이터를 백업하세요. 모든 처리는 브라우저 안에서 이뤄지며 파일이 외부로 전송되지 않습니다.</p></div>' +
      '</div>' +
      '<div class="excel-grid">' +
        '<div class="card">' +
          '<div class="card-head"><div><h3>① 기존 세입자 리스트 가져오기</h3><p class="sub">한국어 헤더를 자동으로 인식해 열을 매칭합니다. 매핑은 다음 단계에서 수정할 수 있어요.</p></div></div>' +
          '<div id="importDrop" class="dropzone">' +
            '<div class="dz-icon">📥</div>' +
            '<b>엑셀 파일을 여기로 끌어다 놓으세요</b>' +
            '<span>.xlsx · .xls · .csv 파일 지원</span>' +
            '<label class="btn primary">파일 선택<input type="file" id="importFile" accept=".xlsx,.xls,.csv" hidden></label>' +
          '</div>' +
          '<div id="importPanel"></div>' +
        '</div>' +
        '<div class="stack">' +
          '<div class="card">' +
            '<h3>② 표준 샘플 엑셀 (.xlsx)</h3>' +
            '<p class="sub">업체가 양식을 확인하거나 테스트할 때 쓰는 표준 서식입니다. 그대로 올리면 자동 매칭됩니다.</p>' +
            '<button type="button" class="btn" data-action="download-template">📄 샘플 엑셀 다운로드</button>' +
          '</div>' +
          '<div class="card">' +
            '<h3>③ 현재 데이터 엑셀 내보내기</h3>' +
            '<p class="sub">세입자 목록과 모든 월의 관리비 청구·수납 내역을 시트별 엑셀 파일로 저장합니다.</p>' +
            '<button type="button" class="btn" data-action="export-xlsx">📊 전체 데이터 엑셀(.xlsx) 내보내기</button>' +
          '</div>' +
          '<div class="card">' +
            '<h3>④ JSON 백업 · 복원</h3>' +
            '<p class="sub">업체 설정·건물·세입자·청구 기록 전체를 JSON 파일로 백업하고 다른 기기에서 그대로 복원합니다.</p>' +
            '<div class="btn-row">' +
              '<button type="button" class="btn" data-action="backup-json">JSON 백업 다운로드</button>' +
              '<button type="button" class="btn" data-action="restore-json">JSON 복원</button>' +
              '<input type="file" id="restoreJsonFile" accept=".json,application/json" hidden>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const drop = view.querySelector('#importDrop');
    const fileInput = view.querySelector('#importFile');
    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) handleImportFile(fileInput.files[0]);
      fileInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.add('dragging'); });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.remove('dragging'); });
    });
    drop.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation(); drop.classList.remove('dragging');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleImportFile(f);
    });
    renderImportPanel();
  }

  async function handleImportFile(file) {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    if (!/\.(xlsx|xls|csv)$/i.test(file.name || '')) { showToast('엑셀(.xlsx, .xls) 또는 .csv 파일만 올릴 수 있습니다.', 'error'); return; }
    try {
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
      if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('시트가 없습니다.');
      importState = {
        fileName: file.name || '업로드 파일',
        workbook: wb,
        sheetNames: wb.SheetNames,
        sheetName: wb.SheetNames[0],
        mode: 'append',
        aoa: [],
        headers: [],
        mapping: []
      };
      loadImportSheet();
    } catch (err) {
      console.error(err);
      showToast('파일을 읽지 못했습니다: ' + (err && err.message ? err.message : err), 'error');
    }
  }

  function loadImportSheet() {
    if (!importState) return;
    const ws = importState.workbook.Sheets[importState.sheetName];
    const aoa = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
    let maxCols = 0;
    aoa.forEach(function (r) { if (r && r.length > maxCols) maxCols = r.length; });
    const headerRow = aoa[0] || [];
    const headers = [];
    for (let i = 0; i < maxCols; i++) {
      const h = headerRow[i];
      const txt = (h instanceof Date ? fmtDate(h) : String(h == null ? '' : h).trim());
      headers.push(txt || ('(열 ' + colLetter(i) + ')'));
    }
    importState.aoa = aoa;
    importState.headers = headers;
    importState.mapping = autoMapHeaders(headers);
    renderImportPanel();
  }

  function normHdr(s) { return String(s == null ? '' : s).toLowerCase().replace(/[\s_\-()\/\[\].]/g, ''); }

  function autoMapHeaders(headers) {
    const map = headers.map(function () { return ''; });
    const used = {};
    const norm = headers.map(normHdr);
    // 1차: 정확히 일치
    FIELD_LIST.forEach(function (f) {
      const syns = (FIELD_SYNONYMS[f.key] || []).map(normHdr);
      for (let i = 0; i < norm.length; i++) {
        if (map[i] || !norm[i]) continue;
        if (syns.indexOf(norm[i]) >= 0) { map[i] = f.key; used[f.key] = true; break; }
      }
    });
    // 2차: 포함 관계 (긴 동의어 우선)
    FIELD_LIST.forEach(function (f) {
      if (used[f.key]) return;
      const syns = (FIELD_SYNONYMS[f.key] || []).map(normHdr).sort(function (a, b) { return b.length - a.length; });
      for (let i = 0; i < norm.length; i++) {
        if (map[i] || !norm[i]) continue;
        for (let j = 0; j < syns.length; j++) {
          const syn = syns[j];
          if (syn.length >= 2 && norm[i].indexOf(syn) >= 0) { map[i] = f.key; used[f.key] = true; break; }
        }
        if (map[i]) break;
      }
    });
    return map;
  }

  function cellPreview(v) {
    if (v == null || v === '') return '빈 값';
    if (v instanceof Date) return fmtDate(v);
    const s = String(v).trim();
    return s.length > 22 ? s.slice(0, 22) + '…' : s;
  }
  function strVal(v) { return v == null ? '' : String(v).trim(); }
  function toInt(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return Math.max(0, Math.round(v));
    const n = Number(String(v).replace(/[^\d.\-]/g, ''));
    return isNaN(n) ? 0 : Math.max(0, Math.round(n));
  }
  function normalizeRoom(v) {
    if (v == null) return '';
    if (typeof v === 'number' && isFinite(v)) return String(Math.round(v));
    return String(v).trim().replace(/\s+/g, '').replace(/호$/, '');
  }
  function normalizePhone(v) {
    if (v == null || v === '') return '';
    let s = String(v).trim();
    let d = s.replace(/[^\d]/g, '');
    if (typeof v === 'number' || /^\d+$/.test(s)) {
      if (d.length === 10 && d.indexOf('10') === 0) d = '0' + d;
    }
    if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return s;
  }
  function dateToYmd(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v.getTime())) return fmtDate(v);
    if (typeof v === 'number') {
      if (v > 20000 && v < 80000 && window.XLSX && window.XLSX.SSF) {
        const o = window.XLSX.SSF.parse_date_code(v);
        if (o && o.y) return o.y + '-' + pad2(o.m) + '-' + pad2(o.d);
      }
      const s = String(Math.round(v));
      if (/^(19|20)\d{6}$/.test(s)) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
      return '';
    }
    const s = String(v).trim();
    let m = /^(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})\s*일?$/.exec(s);
    if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (!m) return '';
    const y = +m[1], mo = +m[2], d = +m[3];
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return y + '-' + pad2(mo) + '-' + pad2(d);
  }
  function normalizeStatus(v) {
    const s = strVal(v);
    if (/퇴실|이사|만료|종료/.test(s)) return '퇴실';
    return '입주';
  }

  function buildImportRows() {
    if (!importState) return [];
    const aoa = importState.aoa || [];
    const mapping = importState.mapping || [];
    const idxOf = {};
    mapping.forEach(function (f, i) { if (f && idxOf[f] == null) idxOf[f] = i; });
    const existingKeys = {};
    state.tenants.forEach(function (t) { existingKeys[buildingName(t.buildingId) + '|' + t.room] = true; });
    const seen = {};
    const rows = [];
    for (let r = 1; r < aoa.length; r++) {
      const raw = aoa[r];
      if (!raw || raw.every(function (c) { return c === '' || c == null; })) continue;
      const get = function (f) { return idxOf[f] != null ? raw[idxOf[f]] : ''; };
      const rec = {
        building: strVal(get('building')),
        room: normalizeRoom(get('room')),
        name: strVal(get('name')),
        phone: normalizePhone(get('phone')),
        deposit: toInt(get('deposit')),
        rent: toInt(get('rent')),
        baseFee: toInt(get('baseFee')),
        leaseStart: dateToYmd(get('leaseStart')),
        leaseEnd: dateToYmd(get('leaseEnd')),
        status: normalizeStatus(get('status')),
        rawStatus: strVal(get('status')),
        errors: [],
        dupFile: false,
        dupExisting: false
      };
      if (!rec.building) rec.errors.push('건물명 누락');
      if (!rec.room) rec.errors.push('호수 누락');
      if (!rec.name) rec.errors.push('세입자명 누락');
      if (rec.rawStatus && /공실|빈방|빈호실|비어/.test(rec.rawStatus)) rec.errors.push('공실 행 제외');
      if (rec.leaseStart && rec.leaseEnd && rec.leaseStart > rec.leaseEnd) rec.errors.push('종료일이 시작일보다 빠름');
      const key = rec.building + '|' + rec.room;
      if (rec.building && rec.room) {
        if (seen[key]) rec.dupFile = true;
        if (existingKeys[key]) rec.dupExisting = true;
        seen[key] = true;
      }
      rows.push(rec);
    }
    return rows;
  }

  function renderImportPanel() {
    const panel = document.getElementById('importPanel');
    if (!panel) return;
    if (!importState) {
      panel.innerHTML = '<div class="import-empty">아직 불러온 파일이 없습니다. 파일을 올리면 <b>시트 선택 → 열(컬럼) 매핑 → 미리보기·검증 → 일괄 등록</b> 순서로 진행됩니다. 표준 양식은 오른쪽 <b>② 샘플 엑셀</b>에서 받을 수 있어요.</div>';
      return;
    }
    const aoa = importState.aoa || [];
    const headers = importState.headers || [];
    const mapping = importState.mapping || [];
    const parsed = buildImportRows();
    const errRows = parsed.filter(function (r) { return r.errors.length; });
    const dupFileRows = parsed.filter(function (r) { return !r.errors.length && r.dupFile; });
    const dupExistingRows = parsed.filter(function (r) { return !r.errors.length && !r.dupFile && r.dupExisting; });
    const importable = parsed.filter(function (r) {
      if (r.errors.length || r.dupFile) return false;
      if (importState.mode === 'append' && r.dupExisting) return false;
      return true;
    });
    const mappedFields = {};
    mapping.forEach(function (f, i) { if (f && mappedFields[f] == null) mappedFields[f] = i; });
    const missingReq = ['building', 'room', 'name'].filter(function (f) { return mappedFields[f] == null; });

    const sheetOptions = importState.sheetNames.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === importState.sheetName ? ' selected' : '') + '>' + esc(s) + '</option>';
    }).join('');

    const mapRows = headers.map(function (h, i) {
      const sample = aoa[1] ? aoa[1][i] : '';
      const opts = ['<option value="">— 무시(사용 안 함) —</option>'].concat(FIELD_LIST.map(function (f) {
        return '<option value="' + f.key + '"' + (mapping[i] === f.key ? ' selected' : '') + '>' + f.label + (REQ_FIELDS[f.key] ? ' (필수)' : '') + '</option>';
      })).join('');
      return '<div class="map-row">' +
        '<div class="map-src"><span class="col-badge">' + colLetter(i) + '</span><div><b>' + esc(h) + '</b><small>예: ' + esc(cellPreview(sample)) + '</small></div></div>' +
        '<span class="map-arrow">→</span>' +
        '<select class="input map-select" data-map-col="' + i + '">' + opts + '</select>' +
      '</div>';
    }).join('');

    const previewRows = parsed.slice(0, 40).map(function (r, i) {
      let tag, trClass = '';
      if (r.errors.length) { tag = '<span class="err-tag">오류: ' + esc(r.errors.join(', ')) + '</span>'; trClass = 'err-row'; }
      else if (r.dupFile) { tag = '<span class="dup-tag">파일 내 중복 · 건너뜀</span>'; trClass = 'dup-row'; }
      else if (importState.mode === 'append' && r.dupExisting) { tag = '<span class="dup-tag">기존 중복 · 건너뜀</span>'; trClass = 'dup-row'; }
      else { tag = '<span class="ok-tag">정상</span>'; }
      return '<tr class="' + trClass + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + esc(r.building || '-') + '</td>' +
        '<td>' + esc(r.room || '-') + '</td>' +
        '<td>' + esc(r.name || '-') + '</td>' +
        '<td>' + esc(r.phone || '-') + '</td>' +
        '<td class="num">' + (r.deposit ? won(r.deposit) : '-') + '</td>' +
        '<td class="num">' + (r.rent ? won(r.rent) : '-') + '</td>' +
        '<td class="num">' + (r.baseFee ? won(r.baseFee) : '-') + '</td>' +
        '<td>' + esc(r.leaseStart || '-') + '</td>' +
        '<td>' + esc(r.leaseEnd || '-') + '</td>' +
        '<td>' + esc(r.status) + '</td>' +
        '<td>' + tag + '</td>' +
      '</tr>';
    }).join('');

    const appendNote = dupExistingRows.length ? ('기존 중복 ' + dupExistingRows.length + '건은 건너뜁니다.') : '';
    panel.innerHTML = '' +
      '<div class="file-chip">' +
        '<span class="file-ico">📄</span>' +
        '<div class="file-meta"><b>' + esc(importState.fileName) + '</b><span>데이터 ' + Math.max(0, aoa.length - 1) + '행 · ' + headers.length + '개 열</span></div>' +
        '<button type="button" class="btn sm ghost" data-action="clear-import">다른 파일</button>' +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">1</span><h4>시트 선택</h4></div>' +
        '<select id="importSheet" class="input">' + sheetOptions + '</select>' +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">2</span><h4>열(컬럼) 매핑</h4><span class="small muted">첫 행을 헤더로 인식했습니다. 드롭다운으로 수정하세요.</span></div>' +
        '<div class="map-list">' + mapRows + '</div>' +
        (missingReq.length ? '<div class="warn-box">필수 항목이 매핑되지 않았습니다: ' + missingReq.map(function (f) { return FIELD_LABEL[f]; }).join(', ') + '</div>' : '') +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">3</span><h4>미리보기 · 검증</h4>' +
          '<span class="small muted">등록 가능 <b>' + importable.length + '건</b>' +
          (errRows.length ? ' · 오류 ' + errRows.length + '건' : '') +
          (dupExistingRows.length ? ' · 기존 중복 ' + dupExistingRows.length + '건' : '') +
          (dupFileRows.length ? ' · 파일 내 중복 ' + dupFileRows.length + '건' : '') + '</span></div>' +
        '<div class="table-wrap preview-wrap"><table class="data-table preview-table">' +
          '<thead><tr><th>#</th><th>건물명</th><th>호수</th><th>세입자명</th><th>연락처</th><th class="num">보증금</th><th class="num">월세</th><th class="num">기본관리비</th><th>계약시작일</th><th>계약종료일</th><th>상태</th><th>검증</th></tr></thead>' +
          '<tbody>' + (previewRows || '<tr><td colspan="12" class="muted" style="text-align:center;padding:18px">표시할 행이 없습니다.</td></tr>') + '</tbody>' +
        '</table></div>' +
        (parsed.length > 40 ? '<p class="small muted" style="margin-top:6px">상위 40건만 표시합니다. (전체 ' + parsed.length + '건)</p>' : '') +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">4</span><h4>등록 방식</h4></div>' +
        '<div class="mode-row">' +
          '<label class="mode-card ' + (importState.mode === 'append' ? 'active' : '') + '">' +
            '<b><input type="radio" name="importMode" value="append"' + (importState.mode === 'append' ? ' checked' : '') + '> 기존 목록에 추가</b>' +
            '<span>지금 있는 세입자 ' + state.tenants.length + '명은 유지하고 새 세대만 추가합니다. 같은 건물·호수가 이미 있으면 건너뜁니다.</span>' +
          '</label>' +
          '<label class="mode-card ' + (importState.mode === 'overwrite' ? 'active' : '') + '">' +
            '<b><input type="radio" name="importMode" value="overwrite"' + (importState.mode === 'overwrite' ? ' checked' : '') + '> 기존 목록 덮어쓰기</b>' +
            '<span>기존 세입자와 청구 기록을 모두 지우고 이 파일의 세입자로 새로 시작합니다.</span>' +
          '</label>' +
        '</div>' +
        '<div class="import-actions">' +
          '<span class="small muted">' + (importState.mode === 'append' ? appendNote : (state.tenants.length ? '기존 세입자 ' + state.tenants.length + '명과 청구 기록이 삭제됩니다.' : '빈 목록에 새로 등록합니다.')) + '</span>' +
          '<button type="button" class="btn primary lg" data-action="do-import"' + (importable.length === 0 ? ' disabled' : '') + '>✅ ' + importable.length + '건 세입자로 등록하기</button>' +
        '</div>' +
      '</div>';
  }

  function performImport() {
    if (!importState) return;
    const mode = importState.mode;
    const parsed = buildImportRows();
    const list = parsed.filter(function (r) {
      if (r.errors.length || r.dupFile) return false;
      if (mode === 'append' && r.dupExisting) return false;
      return true;
    });
    if (!list.length) { showToast('등록할 수 있는 행이 없습니다. 매핑과 파일 내용을 확인해 주세요.', 'error'); return; }
    const skippedErr = parsed.filter(function (r) { return r.errors.length; }).length;
    const skippedDup = parsed.filter(function (r) { return !r.errors.length && (r.dupFile || (mode === 'append' && r.dupExisting)); }).length;

    const doIt = function () {
      if (mode === 'overwrite') {
        state.tenants = [];
        state.buildings = [];
        state.bills = {};
        state.allocations = {};
      }
      let added = 0;
      list.forEach(function (r) {
        let b = state.buildings.find(function (x) { return x.name === r.building; });
        if (!b) { b = { id: uid('b'), name: r.building, address: '' }; state.buildings.push(b); }
        const dupNow = state.tenants.find(function (t) { return t.buildingId === b.id && t.room === r.room; });
        if (dupNow) return;
        state.tenants.push({
          id: uid('t'), buildingId: b.id, room: r.room, name: r.name, phone: r.phone,
          deposit: r.deposit, rent: r.rent, baseFee: r.baseFee,
          leaseStart: r.leaseStart, leaseEnd: r.leaseEnd, status: r.status, memo: ''
        });
        added += 1;
      });
      ensureBillsForMonth(currentYm());
      if (!state.buildings.some(function (x) { return x.id === ui.billBuilding; })) {
        ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
      }
      save();
      importState = null;
      ui.tab = 'tenants';
      ui.tenantBuilding = 'all';
      ui.tenantSearch = '';
      render();
      showToast(added + '건 등록 완료' + (skippedDup ? ' · 중복 ' + skippedDup + '건 건너뜀' : '') + (skippedErr ? ' · 오류 ' + skippedErr + '건 제외' : ''), 'success');
    };

    if (mode === 'overwrite' && (state.tenants.length > 0 || Object.keys(state.bills).length > 0)) {
      confirmModal({
        title: '기존 목록 덮어쓰기',
        message: '기존 세입자 <b>' + state.tenants.length + '명</b>과 모든 청구 기록이 삭제되고, 가져온 <b>' + list.length + '건</b>으로 교체됩니다.<br>이 작업은 되돌릴 수 없습니다. (JSON 백업을 먼저 받아 두면 안전합니다)',
        okText: '덮어쓰기',
        danger: true
      }).then(function (ok) { if (ok) doIt(); });
    } else {
      doIt();
    }
  }

  function downloadTemplate() {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const rows = [
      ['건물명', '호수', '세입자명', '연락처', '보증금', '월세', '기본관리비', '계약시작일', '계약종료일', '상태'],
      ['새빛빌', '101', '홍길동', '010-0000-9001', 10000000, 450000, 60000, '2026-01-01', '2027-12-31', '입주'],
      ['새빛빌', '102', '김가상', '010-0000-9002', 10000000, 450000, 60000, '2026-03-01', '2026-12-31', '입주'],
      ['새빛빌', '201', '이예시', '010-0000-9003', 15000000, 500000, 65000, '2025-06-01', '2027-05-31', '입주'],
      ['별빛하우스', '301', '박샘플', '010-0000-9004', 8000000, 400000, 55000, '2026-02-15', '2026-11-30', '퇴실']
    ];
    const ws = window.XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 14 }, { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 8 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '세입자 목록');
    const guide = [
      ['빌라매니저 — 세입자 업로드 표준 양식 작성 안내'],
      ['1. 첫 번째 행은 반드시 헤더(열 이름)로 두세요. 헤더 이름이 같으면 자동으로 매핑됩니다.'],
      ['2. 필수 항목: 건물명, 호수, 세입자명'],
      ['3. 연락처는 010-0000-0000 형식(문자)을 권장합니다.'],
      ['4. 계약시작일·계약종료일은 2026-01-01 형식 또는 엑셀 날짜 서식으로 입력하세요.'],
      ['5. 상태는 입주 / 퇴실 중 하나로 입력하세요. 비워 두면 입주로 처리됩니다.'],
      ['6. 금액은 숫자만 입력하세요. 쉼표나 "원"이 있어도 자동으로 정리됩니다.'],
      ['7. 이 샘플 파일을 그대로 업로드하면 가상의 건물 2동·4세대가 등록됩니다(퇴실 1세대 포함).']
    ];
    const ws2 = window.XLSX.utils.aoa_to_sheet(guide);
    ws2['!cols'] = [{ wch: 95 }];
    window.XLSX.utils.book_append_sheet(wb, ws2, '작성 안내');
    window.XLSX.writeFile(wb, '빌라매니저_세입자_업로드_샘플.xlsx');
    showToast('표준 샘플 엑셀을 다운로드했습니다.', 'success');
  }

  function exportDataXlsx() {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const wb = window.XLSX.utils.book_new();

    const tHead = ['건물명', '호수', '세입자명', '연락처', '보증금', '월세', '기본관리비', '계약시작일', '계약종료일', '상태', '메모'];
    const tRows = [tHead].concat(sortedTenants(state.tenants).map(function (t) {
      return [buildingName(t.buildingId), t.room, t.name, t.phone || '', Number(t.deposit) || 0, Number(t.rent) || 0, Number(t.baseFee) || 0, t.leaseStart || '', t.leaseEnd || '', t.status || '입주', t.memo || ''];
    }));
    const ws1 = window.XLSX.utils.aoa_to_sheet(tRows);
    ws1['!cols'] = [{ wch: 14 }, { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 8 }, { wch: 24 }];
    window.XLSX.utils.book_append_sheet(wb, ws1, '세입자 목록');

    const bHead = ['청구월', '건물명', '호수', '세입자명'].concat(ITEMS.map(function (i) { return i.label; })).concat(['합계', '납부상태', '납부액']);
    const keys = Object.keys(state.bills).sort(function (a, b) {
      const pa = a.split('|'), pb = b.split('|');
      if (pa[0] !== pb[0]) return pa[0] < pb[0] ? -1 : 1;
      const ta = state.tenants.find(function (x) { return x.id === pa[1]; });
      const tb = state.tenants.find(function (x) { return x.id === pb[1]; });
      const ka = ta ? tenantSortKey(ta) : 'zzz', kb = tb ? tenantSortKey(tb) : 'zzz';
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    const bRows = [bHead];
    keys.forEach(function (k) {
      const p = k.split('|');
      const t = state.tenants.find(function (x) { return x.id === p[1]; });
      if (!t) return;
      const b = state.bills[k];
      bRows.push([p[0], buildingName(t.buildingId), t.room, t.name]
        .concat(ITEMS.map(function (it) { return Math.max(0, Number(b.items[it.key]) || 0); }))
        .concat([billTotal(b), STATUS_LABEL[b.status] || b.status, billPaidAmount(b)]));
    });
    const ws2 = window.XLSX.utils.aoa_to_sheet(bRows);
    ws2['!cols'] = [{ wch: 9 }, { wch: 14 }, { wch: 7 }, { wch: 12 }].concat(ITEMS.map(function () { return { wch: 11 }; })).concat([{ wch: 11 }, { wch: 9 }, { wch: 11 }]);
    window.XLSX.utils.book_append_sheet(wb, ws2, '관리비 청구내역');

    const sRows = [
      ['항목', '내용'],
      ['관리업체명', state.settings.companyName || ''],
      ['담당 연락처', state.settings.contact || ''],
      ['입금 은행', state.settings.bankName || ''],
      ['입금 계좌번호', state.settings.accountNo || ''],
      ['예금주', state.settings.accountHolder || ''],
      ['기본 납부기한', state.settings.dueType === 'day' ? ('매월 ' + state.settings.dueDay + '일') : '매월 말일'],
      ['입금 안내 문구', state.settings.billMemo || ''],
      ['내보낸 시각', new Date().toLocaleString('ko-KR')]
    ];
    const ws3 = window.XLSX.utils.aoa_to_sheet(sRows);
    ws3['!cols'] = [{ wch: 16 }, { wch: 40 }];
    window.XLSX.utils.book_append_sheet(wb, ws3, '업체 설정');

    window.XLSX.writeFile(wb, '빌라매니저_전체데이터_' + todayYMD().replace(/-/g, '') + '.xlsx');
    showToast('전체 데이터를 엑셀(.xlsx)로 내보냈습니다.', 'success');
  }

  function backupJson() {
    const payload = { app: 'villa-manager', version: 1, exportedAt: new Date().toISOString(), data: state };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      '빌라매니저_백업_' + todayYMD().replace(/-/g, '') + '.json');
    showToast('JSON 백업 파일을 저장했습니다.', 'success');
  }

  async function handleRestoreFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const obj = JSON.parse(text);
      const data = obj && obj.app === 'villa-manager' ? obj.data : (obj && Array.isArray(obj.tenants) ? obj : null);
      if (!data || !Array.isArray(data.tenants) || !Array.isArray(data.buildings)) throw new Error('빌라매니저 백업 파일 형식이 아닙니다.');
      const ok = await confirmModal({
        title: 'JSON 백업 복원',
        message: '현재 데이터(세입자 ' + state.tenants.length + '명)가 백업 파일의 데이터(세입자 ' + data.tenants.length + '명)로 모두 바뀝니다. 계속할까요?',
        okText: '복원', danger: true
      });
      if (!ok) return;
      state = normalizeState(data);
      save();
      ui.tenantBuilding = 'all'; ui.tenantSearch = '';
      ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
      render();
      showToast('백업을 복원했습니다. (세입자 ' + state.tenants.length + '명)', 'success');
    } catch (err) {
      console.error(err);
      showToast('복원 실패: ' + (err && err.message ? err.message : '파일을 읽을 수 없습니다.'), 'error');
    }
  }

  /* ============================================================
     12. 업체 설정
     ============================================================ */
  function renderSettings() {
    const s = state.settings;
    return '' +
      '<div class="page-head"><div><h2>업체 설정</h2><p class="sub">고지서와 안내 문자에 표시되는 관리업체 정보, 입금 계좌, 기본 납부기한을 설정합니다. 설정은 이 브라우저에 자동 저장됩니다.</p></div></div>' +
      '<div class="settings-grid">' +
        '<div class="card">' +
          '<h3>관리업체 정보</h3>' +
          '<div class="form-grid" style="margin-top:14px">' +
            '<label class="form-field"><span>관리업체명 *</span><input id="setCompanyName" class="input" value="' + esc(s.companyName) + '" placeholder="예: (주)한빛주택관리"></label>' +
            '<label class="form-field"><span>담당 연락처 (문의 전화)</span><input id="setContact" class="input" value="' + esc(s.contact) + '" placeholder="010-0000-1234"></label>' +
            '<label class="form-field"><span>입금 은행</span><input id="setBankName" class="input" value="' + esc(s.bankName) + '" placeholder="예: 가상은행"></label>' +
            '<label class="form-field"><span>입금 계좌번호</span><input id="setAccountNo" class="input" value="' + esc(s.accountNo) + '" placeholder="예: 110-000-000000"></label>' +
            '<label class="form-field"><span>예금주</span><input id="setAccountHolder" class="input" value="' + esc(s.accountHolder) + '" placeholder="예금주 이름"></label>' +
            '<label class="form-field"><span>기본 납부기한</span>' +
              '<div class="inline-group">' +
                '<select id="setDueType" class="input" style="flex:1">' +
                  '<option value="eom"' + (s.dueType !== 'day' ? ' selected' : '') + '>매월 말일</option>' +
                  '<option value="day"' + (s.dueType === 'day' ? ' selected' : '') + '>매월 지정일</option>' +
                '</select>' +
                '<span class="inline-day" id="dueDayWrap"' + (s.dueType === 'day' ? '' : ' hidden') + '><input id="setDueDay" type="number" class="input" min="1" max="28" value="' + (Number(s.dueDay) || 25) + '"><span>일</span></span>' +
              '</div></label>' +
            '<label class="form-field span2"><span>입금 안내 문구 (스마트 고지서 하단)</span><input id="setBillMemo" class="input" value="' + esc(s.billMemo) + '" placeholder="예: 입금 시 세입자 성명(호수)으로 입금해 주세요."></label>' +
          '</div>' +
          '<div class="form-actions"><button type="button" class="btn primary" data-action="save-settings">설정 저장</button></div>' +
        '</div>' +
        '<div class="stack">' +
          '<div class="card">' +
            '<h3>샘플 데이터</h3>' +
            '<p class="sub">가상의 건물 2동(해오름빌 8세대 · 다온빌리지 6세대) 샘플로 모든 기능을 바로 체험할 수 있습니다.</p>' +
            '<div class="btn-row">' +
              '<button type="button" class="btn" data-action="load-sample">✨ 샘플 데이터 불러오기</button>' +
              '<button type="button" class="btn danger-ghost" data-action="reset-all">전체 데이터 초기화</button>' +
            '</div>' +
            '<p class="small muted" style="margin-top:10px">현재: 건물 ' + state.buildings.length + '동 · 세입자 ' + state.tenants.length + '명 · 청구 기록 ' + Object.keys(state.bills).length + '건</p>' +
          '</div>' +
          '<div class="card">' +
            '<h3>데이터 백업 · 복원</h3>' +
            '<p class="sub">모든 데이터는 이 브라우저(localStorage)에만 저장됩니다. JSON 파일로 백업하고 다른 PC·브라우저에서 복원하세요.</p>' +
            '<div class="btn-row">' +
              '<button type="button" class="btn" data-action="backup-json">JSON 백업 다운로드</button>' +
              '<button type="button" class="btn" data-action="restore-json">JSON 복원</button>' +
              '<input type="file" id="restoreJsonFile" accept=".json,application/json" hidden>' +
            '</div>' +
          '</div>' +
          '<div class="card">' +
            '<h3>이용 안내</h3>' +
            '<p class="sub">· 모든 데이터는 <b>이 브라우저에만</b> 저장되며 서버로 전송되지 않습니다.<br>' +
            '· 스마트 고지서 링크(<code>?bill=...</code>)에는 고지서 내용이 압축되어 들어가 세입자 폰에서 서버 없이 열립니다.<br>' +
            '· 브라우저 데이터를 지우면 기록도 사라지니 JSON 백업을 주기적으로 받아 두세요.<br>' +
            '· 샘플 데이터의 이름·연락처·계좌는 모두 가상의 값입니다.</p>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function saveSettings() {
    const g = function (id) { const el = document.getElementById(id); return el ? el.value : ''; };
    const companyName = g('setCompanyName').trim();
    if (!companyName) { showToast('관리업체명을 입력해 주세요.', 'error'); return; }
    const dueType = g('setDueType') === 'day' ? 'day' : 'eom';
    let dueDay = Math.round(Number(g('setDueDay')) || 25);
    dueDay = Math.min(28, Math.max(1, dueDay));
    state.settings = Object.assign({}, state.settings, {
      companyName: companyName,
      contact: g('setContact').trim(),
      bankName: g('setBankName').trim(),
      accountNo: g('setAccountNo').trim(),
      accountHolder: g('setAccountHolder').trim(),
      dueType: dueType,
      dueDay: dueDay,
      billMemo: g('setBillMemo').trim()
    });
    save();
    render();
    showToast('업체 설정을 저장했습니다.', 'success');
  }

  function askLoadSample() {
    const hasData = state.tenants.length > 0 || Object.keys(state.bills).length > 0;
    const doIt = function () {
      const keepSettings = state.settings;
      state = buildSampleState();
      if (keepSettings && keepSettings.companyName) {
        state.settings.companyName = keepSettings.companyName;
        state.settings.contact = keepSettings.contact;
        state.settings.bankName = keepSettings.bankName;
        state.settings.accountNo = keepSettings.accountNo;
        state.settings.accountHolder = keepSettings.accountHolder;
        state.settings.billMemo = keepSettings.billMemo;
        state.settings.dueType = keepSettings.dueType;
        state.settings.dueDay = keepSettings.dueDay;
      }
      ensureBillsForMonth(currentYm());
      ui.tenantBuilding = 'all'; ui.tenantSearch = ''; ui.tenantShowMoved = false;
      ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
      ui.billYm = currentYm();
      save(); render();
      showToast('샘플 데이터를 불러왔습니다. (가상 건물 2동 · 14세대)', 'success');
    };
    if (!hasData) { doIt(); return; }
    confirmModal({
      title: '샘플 데이터 불러오기',
      message: '현재 데이터(세입자 ' + state.tenants.length + '명)가 <b>가상 샘플 데이터</b>(해오름빌 8세대 · 다온빌리지 6세대)로 교체됩니다.<br>업체 설정은 그대로 유지됩니다. 계속할까요?',
      okText: '샘플 불러오기'
    }).then(function (ok) { if (ok) doIt(); });
  }

  function askResetAll() {
    confirmModal({
      title: '전체 데이터 초기화',
      message: '모든 건물·세입자·청구 기록이 삭제되어 <b>내 데이터만 쓰는 빈 상태</b>가 됩니다.<br>업체 설정은 유지되며, 되돌릴 수 없습니다. 계속할까요?',
      okText: '초기화', danger: true
    }).then(function (ok) {
      if (!ok) return;
      state = normalizeState({ settings: state.settings, buildings: [], tenants: [], bills: {}, allocations: {}, meta: {} });
      ui.tenantBuilding = 'all'; ui.tenantSearch = ''; ui.tenantShowMoved = false;
      ui.billBuilding = 'all'; ui.billYm = currentYm();
      save(); render();
      showToast('모든 데이터를 초기화했습니다. 이제 내 데이터만으로 시작합니다.');
    });
  }

  /* ============================================================
     13. 세입자 전용 스마트 고지서 모드 (?bill=...)
     ============================================================ */
  function bootTenantMode(billParam) {
    document.body.classList.add('tenant-mode');
    const admin = document.getElementById('adminRoot');
    if (admin) admin.style.display = 'none';
    const root = document.getElementById('tenantRoot');
    root.hidden = false;

    let payload = null;
    try {
      payload = decodeBillPayload(billParam);
      if (!payload || typeof payload !== 'object' || typeof payload.tot !== 'number' || !payload.b) throw new Error('잘못된 고지서 데이터');
    } catch (err) {
      console.warn('고지서 링크 해석 실패', err);
    }
    if (!payload) {
      document.title = '고지서를 불러올 수 없습니다';
      root.innerHTML = '<div class="tenant-shell"><div class="bill-card invalid-card">' +
        '<div class="invalid-ico">⚠️</div><h2>고지서를 불러올 수 없습니다</h2>' +
        '<p>링크가 잘렸거나 올바르지 않은 주소입니다.<br>관리업체에 고지서 링크를 다시 요청해 주세요.</p>' +
      '</div></div>';
      return;
    }
    document.title = ymLabel(payload.ym) + ' 관리비 고지서 · ' + payload.b + ' ' + payload.r + '호';
    root.innerHTML = '<div class="tenant-shell">' +
      '<div class="tenant-head"><span class="tenant-dot"></span>모바일 스마트 고지서</div>' +
      '<div class="bill-card" id="tenantBillCard">' + billCardInner(payload) + '</div>' +
      '<div class="tenant-actions"><button type="button" class="btn ghost block" id="tenantPrintBtn">🖨 인쇄 · PDF로 저장</button></div>' +
      '<p class="tenant-foot-note">' + esc(payload.co || '') + '에서 발송한 모바일 고지서입니다.<br>문의 전화 ' + esc(payload.tel || '-') + '</p>' +
    '</div>';
    const btn = document.getElementById('tenantPrintBtn');
    if (btn) btn.addEventListener('click', function () { printBillHTML(payload); });
  }

  /* ============================================================
     14. 이벤트 위임 (관리자 화면)
     ============================================================ */
  function onViewClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    switch (action) {
      case 'goto-tab':
        switchTab(el.dataset.tab);
        break;
      case 'goto-billing':
        ui.billBuilding = el.dataset.building || 'all';
        ui.billYm = currentYm();
        switchTab('billing');
        break;
      case 'filter-building':
        ui.tenantBuilding = el.dataset.building;
        render();
        break;
      case 'open-add-tenant':
        openTenantModal(null);
        break;
      case 'edit-tenant':
        openTenantModal(el.dataset.id);
        break;
      case 'delete-tenant':
        askDeleteTenant(el.dataset.id);
        break;
      case 'moveout-tenant':
        toggleMoveout(el.dataset.id);
        break;
      case 'manage-buildings':
        openBuildingModal();
        break;
      case 'cycle-status':
        cycleStatus(el.dataset.tid);
        break;
      case 'preview-bill':
        openBillPreview(el.dataset.tid, el.dataset.ym || ui.billYm);
        break;
      case 'copy-link':
        copyBillLink(el.dataset.tid, el.dataset.ym || ui.billYm);
        break;
      case 'apply-allocation':
        applyAllocation();
        break;
      case 'generate-bills':
        generateBills();
        break;
      case 'download-template':
        downloadTemplate();
        break;
      case 'export-xlsx':
        exportDataXlsx();
        break;
      case 'backup-json':
        backupJson();
        break;
      case 'restore-json': {
        const inp = document.getElementById('restoreJsonFile');
        if (inp) inp.click();
        break;
      }
      case 'load-sample':
        askLoadSample();
        break;
      case 'reset-all':
        askResetAll();
        break;
      case 'save-settings':
        saveSettings();
        break;
      case 'do-import':
        performImport();
        break;
      case 'clear-import':
        importState = null;
        renderImportPanel();
        break;
      default:
        break;
    }
  }

  function onViewChange(e) {
    const el = e.target;
    if (!el) return;

    if (el.matches('[data-bill-item]')) {
      const tid = el.dataset.tid, item = el.dataset.item;
      const bill = getBill(ui.billYm, tid);
      if (!bill) return;
      bill.items[item] = Math.max(0, Math.round(Number(el.value) || 0));
      if (bill.status === 'partial') bill.paid = Math.min(Math.max(0, Number(bill.paid) || 0), billTotal(bill));
      save();
      refreshBillingRow(tid);
      refreshBillingSummary();
      return;
    }
    if (el.matches('[data-bill-paid]')) {
      const tid = el.dataset.tid;
      const bill = getBill(ui.billYm, tid);
      if (!bill) return;
      bill.paid = Math.min(billTotal(bill), Math.max(0, Math.round(Number(el.value) || 0)));
      el.value = bill.paid;
      save();
      refreshBillingRow(tid);
      refreshBillingSummary();
      return;
    }
    if (el.id === 'billYm') {
      ui.billYm = el.value || currentYm();
      render();
      return;
    }
    if (el.id === 'billBuilding') {
      ui.billBuilding = el.value || 'all';
      render();
      return;
    }
    if (el.id === 'showMoved') {
      ui.tenantShowMoved = !!el.checked;
      updateTenantTable();
      return;
    }
    if (el.id === 'importFile') return; // change handled by direct listener
    if (el.id === 'restoreJsonFile') {
      const f = el.files && el.files[0];
      el.value = '';
      if (f) handleRestoreFile(f);
      return;
    }
    if (el.id === 'importSheet') {
      if (!importState) return;
      importState.sheetName = el.value;
      loadImportSheet();
      return;
    }
    if (el.matches('[data-map-col]')) {
      if (!importState) return;
      const col = Number(el.dataset.mapCol);
      const val = el.value;
      const prev = importState.mapping[col];
      if (val) {
        // 같은 필드가 다른 열에 이미 매핑돼 있으면 해제
        importState.mapping = importState.mapping.map(function (f, i) { return (i !== col && f === val) ? '' : f; });
      }
      importState.mapping[col] = val;
      renderImportPanel();
      return;
    }
    if (el.name === 'importMode') {
      if (!importState) return;
      importState.mode = el.value === 'overwrite' ? 'overwrite' : 'append';
      renderImportPanel();
      return;
    }
    if (el.id === 'setDueType') {
      const wrap = document.getElementById('dueDayWrap');
      if (wrap) wrap.hidden = el.value !== 'day';
      return;
    }
  }

  function onViewInput(e) {
    const el = e.target;
    if (!el) return;
    if (el.id === 'tenantSearch') {
      ui.tenantSearch = el.value;
      updateTenantTable();
      return;
    }
    if (el.id === 'allocWater' || el.id === 'allocElectric' || el.id === 'allocCleaning') {
      const map = { allocWater: 'prevWater', allocElectric: 'prevElectric', allocCleaning: 'prevCleaning' };
      const prev = document.getElementById(map[el.id]);
      if (prev) prev.textContent = allocPreviewText(el.value, Number(prev.dataset.units) || 0);
      return;
    }
  }

  /* 문서 수준: 스마트 고지서의 계좌번호 복사 버튼 (관리자 미리보기 · 세입자 화면 공용) */
  document.addEventListener('click', function (e) {
    const btn = e.target.closest && e.target.closest('.bc-copy-btn');
    if (!btn) return;
    const acc = btn.dataset.acc || '';
    if (!acc) { showToast('복사할 계좌번호가 없습니다.', 'error'); return; }
    copyText(acc, '입금 계좌번호가 복사되었습니다: ' + acc);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
