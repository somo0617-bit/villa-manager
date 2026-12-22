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
     0. 모드 · 클라우드(Supabase) 상태
     appMode: 'landing' (진입 화면) | 'demo' (브라우저 데모) | 'cloud' (업체 클라우드)
     ============================================================ */
  const IS_CLOUD_CFG = !!(window.VM_CONFIG && window.VM_CONFIG.SUPABASE_URL && window.VM_CONFIG.SUPABASE_ANON_KEY && window.supabase && window.supabase.createClient);
  const CLOUD_COMPANY_KEY = 'villa-manager.cloudCompany';
  let sb = null;
  let appMode = 'landing';
  let adminUIReady = false;
  function isCloud() { return appMode === 'cloud'; }

  const cloud = {
    user: null, email: '', companyId: null, company: null, role: 'member', memberships: [],
    status: 'idle',        // idle | syncing | synced | error
    error: '', lastSyncAt: null, lastSynced: null,
    syncing: false, syncQueued: false, syncTimer: null, retryTimer: null, retryDelay: 4000,
    remoteTimer: null, lastOwnWriteAt: 0, pullSeq: 0, channel: null, ready: false, errorToastShown: false,
    remoteAsAdmin: false, notices: [], tickets: [], ticketTimer: null, noticeTimer: null
  };
  const landing = { tab: 'login', busy: false, notice: '' };

  /* 운영자 콘솔(?admin=1) 상태 */
  const ops = {
    user: null, email: '', busy: false, tab: 'overview', stats: null, companies: [], tickets: [], notices: [],
    companySearch: '', companyFilter: 'all', ticketFilter: 'all', editingTicketId: null,
    channel: null, refreshTimer: null, error: '', lastOwnWriteAt: 0
  };

  const PLAN_LABEL = { trial: '체험판', lite: '라이트', pro: '프로', enterprise: '엔터프라이즈' };
  const COMPANY_STATUS_LABEL = { active: '이용중', suspended: '일시정지', expired: '기간 만료' };
  const TICKET_STATUS_LABEL = { open: '대기중', in_progress: '처리중', resolved: '완료' };
  const TICKET_STATUS_CLASS = { open: 'amber', in_progress: 'blue', resolved: 'green' };
  const TICKET_CATEGORY_LABEL = { usage: '사용 문의', excel: '엑셀 이관 오류', billing: '고지서·정산', feature: '기능 요청', payment: '결제·구독' };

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

  /* ---------- 문자 · 알림톡 발송 (시연 모드 + 실발송 연동 구조) ---------- */
  const SEND_CHANNEL_LABEL = {
    alimtalk: '카카오 알림톡 우선 (실패 시 문자 대체)',
    lms: '장문 문자 (LMS)',
    sms: '단문 문자 (SMS)'
  };
  const SEND_CHANNEL_SHORT = { alimtalk: '알림톡 우선', lms: 'LMS', sms: 'SMS' };
  // 건당 참고 실비 (발송 대행사 충전 기준 · 실제 요금은 대행사·요금제에 따라 다름)
  const SEND_CHANNEL_COST = { alimtalk: 8, lms: 30, sms: 20 };
  const SEND_CHANNEL_COST_NOTE = '알림톡 약 8원/건 · LMS 약 30원/건 · SMS 약 20원/건 (발송 대행사 충전 기준 참고)';
  const SEND_STATUS_LABEL = { unsent: '미발송', sent: '발송완료', demo: '시연발송', fail: '실패' };
  const SEND_STATUS_CLASS = { unsent: 'gray', sent: 'green', demo: 'blue', fail: 'red' };
  const SEND_LOG_STATUS_LABEL = { success: '성공', demo: '시연', fail: '실패' };
  const SEND_LOG_STATUS_CLASS = { success: 'green', demo: 'blue', fail: 'red' };
  const SEND_LOG_LIMIT = 300;
  const SEND_AGENCY_LABEL = { solapi: '솔라피(Solapi)', aligo: '알리고(Aligo)' };

  const FIELD_LIST = [
    { key: 'building', label: '건물명' },
    { key: 'address', label: '주소 (건물 주소)' },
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
    building: ['건물명', '건물', '주택명', '빌라명', '건물이름', '주택', '빌딩', '다가구명', '아파트명', '빌라', '건물명칭', '주택이름', '동', '동명', '건물동', '단지명', '물건명'],
    address: ['주소', '소재지', '건물주소', '도로명', '지번', 'address', 'addr', '건물주소지', '소재지주소', '주소지', '도로명주소', '지번주소', '건물소재지', '건물위치'],
    room: ['호수', '호실', '호', '방번호', '세대', '룸', '호수번호', '세대호수', '호실명', '동호수'],
    name: ['세입자', '성명', '임차인', '이름', '세입자명', '임차인명', '입주자', '입주자명', '계약자', '계약자명', '세입자성명'],
    phone: ['연락처', '전화번호', '휴대폰', '휴대전화', '전화', '휴대폰번호', '핸드폰', '폰번호', '연락처번호', '휴대전화번호', '이동전화1', '이동전화', '전화1', '이동전화번호'],
    deposit: ['보증금', '임대보증금'],
    rent: ['월세', '월임대료', '임대료', '월세금액', '월 임대료'],
    baseFee: ['기본관리비', '관리비', '기본관리비용', '월관리비', '기본 관리비', '관리비(기본)'],
    leaseStart: ['계약시작일', '계약시작', '시작일', '임대시작일', '입주일', '입주일자', '계약시작일자', '계약 시작일'],
    leaseEnd: ['계약종료일', '계약종료', '종료일', '임대종료일', '만료일', '해약일자', '해약일', '만기일자', '만기일', '계약종료일자', '계약 종료일'],
    status: ['상태', '거주상태', '입주상태', '계약상태', '입주여부']
  };

  // 세입자 열이 아닌 '건물주(임대인)·사업자' 정보 열 — '건물주전화'가 연락처나 '건물주'가 건물명으로 잘못 매핑되지 않게 제외
  // (단 '건물주소'·'소재지'처럼 주소를 뜻하는 열은 제외하지 않음)
  const IGNORE_HEADER_RES = [/건물주(?!소)/, /임대인/, /소유주/, /소유자/, /집주인/, /사업자/, /등기/, /관리사무소/, /관리인/];
  function isIgnoredHeader(h) {
    const n = normHdr(h);
    if (!n) return true;
    if (n.indexOf('주소') >= 0 || n.indexOf('소재지') >= 0) return false;
    return IGNORE_HEADER_RES.some(function (re) { return re.test(n); });
  }

  /* ---------- 관리비·수납 내역 엑셀 이관용 필드 ---------- */
  const BILL_FIELD_LIST = [
    { key: 'ym', label: '청구월' },
    { key: 'building', label: '건물명' },
    { key: 'room', label: '호수' },
    { key: 'name', label: '세입자명 (참고)' },
    { key: 'base', label: '기본관리비' },
    { key: 'water', label: '수도' },
    { key: 'electric', label: '전기' },
    { key: 'internet', label: '인터넷' },
    { key: 'parking', label: '주차' },
    { key: 'cleaning', label: '청소' },
    { key: 'other', label: '기타' },
    { key: 'total', label: '총청구액 (합계)' },
    { key: 'status', label: '납부상태' },
    { key: 'paid', label: '부분납금액 (수납액)' }
  ];
  const BILL_FIELD_LABEL = {};
  BILL_FIELD_LIST.forEach(function (f) { BILL_FIELD_LABEL[f.key] = f.label; });
  const BILL_REQ_FIELDS = { ym: true, building: true, room: true };
  const BILL_ITEM_KEYS = ['base', 'water', 'electric', 'internet', 'parking', 'cleaning', 'other'];

  const BILL_FIELD_SYNONYMS = {
    ym: ['청구월', '청구년월', '청구연월', '부과월', '부과년월', '부과연월', '관리비월', '고지월', '기준월', '해당월', '청구월분', '부과월분', '년월', '연월', '월분'],
    building: ['건물명', '건물', '주택명', '빌라명', '건물이름', '주택', '빌딩', '다가구명', '아파트명', '빌라', '건물명칭', '주택이름', '동'],
    room: ['호수', '호실', '호', '방번호', '세대', '룸', '호수번호', '세대호수'],
    name: ['세입자명', '세입자', '성명', '임차인', '이름', '입주자', '입주자명', '계약자', '계약자명', '임차인명', '세입자성명'],
    base: ['기본관리비', '기본관리비용', '기본관리', '일반관리비', '기본료', '관리비기본', '관리비'],
    water: ['수도', '수도비', '상수도', '수도료', '상하수도', '수도요금', '상수도료'],
    electric: ['전기', '전기비', '전기료', '전기요금', '전력', '전력비'],
    internet: ['인터넷', '인터넷비', '인터넷료', '통신비', '인터넷요금', '와이파이'],
    parking: ['주차', '주차비', '주차료', '주차요금'],
    cleaning: ['청소', '청소비', '청소료', '청소요금', '위생비'],
    other: ['기타', '기타비', '기타금액', '기타관리비', '기타요금', '잡비'],
    total: ['합계', '총청구액', '청구합계', '총액', '청구액', '총관리비', '관리비합계', '청구총액', '합계금액', '총부과액', '부과합계', '총금액', '청구금액', '부과액', '월합계', '총합계'],
    status: ['납부상태', '납부여부', '수납상태', '수납여부', '납기상태', '상태', '납부결과', '수납결과'],
    paid: ['부분납금액', '납부액', '수납액', '납부금액', '수납금액', '실수납액', '입금액', '납입액', '수납된금액', '납부한금액', '실납부액']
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
    if (appMode === 'cloud' && window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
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
      billMemo: '입금 시 세입자 성명(호수)으로 입금해 주세요.',
      giroNo: ''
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
    st.settings.giroNo = String(st.settings.giroNo == null ? '' : st.settings.giroNo).replace(/\D/g, '').slice(0, 7);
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
    if (appMode === 'cloud') { cloudScheduleSync(); return; }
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
    // 세대별 사용량 예시(㎥ · kWh)
    const waterUse = [8.4, 10.2, 9.1, 12.5, 7.8, 8.9, 15.3, 11.0, 6.7, 7.4, 8.2, 9.6, 10.8, 7.1];
    const elecUse = [215, 240, 198, 305, 176, 221, 288, 254, 162, 189, 205, 233, 178, 210];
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
      bills[ym + '|' + t.id] = { items: items, status: status, paid: paid, waterUsage: waterUse[k], elecUsage: elecUse[k] };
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
  function buildingAddress(id) { const b = buildingById(id); return b ? (b.address || '') : ''; }
  function buildingLabel(id) { const b = buildingById(id); return b ? (b.name + (b.address && normBldKey(b.address) !== normBldKey(b.name) ? ' · ' + b.address : '')) : '이름 없는 건물'; }
  function buildingAddrText(b) { return (b && b.address && normBldKey(b.address) !== normBldKey(b.name)) ? b.address : ''; }
  function buildingCellHtml(id) {
    const b = buildingById(id);
    if (!b) return '이름 없는 건물';
    const at = buildingAddrText(b);
    return '<b class="bld-cell-name">' + esc(b.name) + '</b>' + (at ? '<span class="bld-cell-addr">' + esc(at) + '</span>' : '');
  }
  // 건물 식별 키(건물명·주소) 비교용 — 공백·괄호·구분자를 무시
  function normBldKey(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, '').replace(/[()\[\]{},·・\/]/g, ''); }
  /* 주소·건물명별 건물 찾기 (자동 그룹핑)
     · 건물명+주소 모두 → (건물명+주소)가 같은 기존 건물 (같은 이름이라도 주소가 다르면 다른 건물)
     · 건물명만 → 같은 이름의 건물(주소 없는 기존 건물 우선)
     · 주소만 → 같은 주소의 건물 (또는 주소가 건물명으로 채워진 건물) */
  function findBuildingForImport(name, address) {
    const nk = normBldKey(name), ak = normBldKey(address);
    if (!nk && !ak) return null;
    if (nk && ak) {
      return state.buildings.find(function (b) { return normBldKey(b.name) === nk && normBldKey(b.address) === ak; }) || null;
    }
    if (nk) {
      const same = state.buildings.filter(function (b) { return normBldKey(b.name) === nk; });
      if (!same.length) return null;
      const noAddr = same.find(function (b) { return !normBldKey(b.address); });
      return noAddr || same[0];
    }
    const byAddr = state.buildings.find(function (b) { return normBldKey(b.address) === ak; });
    if (byAddr) return byAddr;
    return state.buildings.find(function (b) { return normBldKey(b.name) === ak; }) || null;
  }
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

  /* ---------- 수도 사용량(㎥) · 전기 사용량(kWh) — 선택 입력, 소수점 둘째 자리까지 ---------- */
  function usageVal(v) {
    if (v === '' || v == null) return null;
    const n = Number(v);
    if (!isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
  }
  function fmtUsage(v) {
    const n = usageVal(v);
    if (n == null) return '';
    return n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  }
  function usageMiniHtml(bill) {
    const wu = usageVal(bill && bill.waterUsage), eu = usageVal(bill && bill.elecUsage);
    if (wu == null && eu == null) return '';
    const parts = [];
    if (wu != null) parts.push('수도 ' + fmtUsage(wu) + '㎥');
    if (eu != null) parts.push('전기 ' + fmtUsage(eu) + 'kWh');
    return '<div class="usage-mini">' + parts.join(' · ') + '</div>';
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

  /* ---------- 지로(OCR) 고객조회번호 · 간이 검증번호 ---------- */
  function giroCustomerNo(tenant) {
    const bi = state.buildings.findIndex(function (b) { return b.id === tenant.buildingId; });
    const bcode = pad2((bi < 0 ? 0 : bi) + 1);
    let rd = String(tenant.room == null ? '' : tenant.room).replace(/\D/g, '');
    if (!rd) rd = '0';
    rd = rd.slice(-4).padStart(4, '0');
    return (bcode + rd).slice(0, 8);
  }
  function giroCheckDigit(giro, cnum, amount) {
    const s = String(giro) + String(cnum) + String(Math.max(0, Math.round(Number(amount) || 0)));
    let sum = 0;
    for (let i = 0; i < s.length; i++) sum += (Number(s.charAt(i)) || 0) * ((i % 2) ? 3 : 7);
    return String((10 - (sum % 10)) % 10);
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
    const giro = String(s.giroNo || '').replace(/\D/g, '').slice(0, 7);
    const cnum = giro ? giroCustomerNo(tenant) : '';
    const payload = {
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
      pd: st === 'partial' ? billPaidAmount(bill) : (st === 'paid' ? tot : 0),
      gn: giro,
      cn: cnum,
      gc: giro ? giroCheckDigit(giro, cnum, tot) : ''
    };
    const wu = bill ? usageVal(bill.waterUsage) : null;
    const eu = bill ? usageVal(bill.elecUsage) : null;
    if (wu != null) payload.wu = wu;
    if (eu != null) payload.eu = eu;
    return payload;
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
    const wu = usageVal(d.wu), eu = usageVal(d.eu);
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
        ((wu != null || eu != null)
          ? '<div class="bc-section-title">이번 달 사용량</div>' +
            '<div class="bc-usage">' +
              (wu != null ? '<div class="bc-usage-item"><span>수도</span><b>' + fmtUsage(wu) + '<small>㎥</small></b></div>' : '') +
              (eu != null ? '<div class="bc-usage-item"><span>전기</span><b>' + fmtUsage(eu) + '<small>kWh</small></b></div>' : '') +
            '</div>'
          : '') +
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
    const wu = usageVal(d.wu), eu = usageVal(d.eu);
    const useParts = [];
    if (wu != null) useParts.push('수도 ' + fmtUsage(wu) + '㎥');
    if (eu != null) useParts.push('전기 ' + fmtUsage(eu) + 'kWh');
    return '[' + d.co + '] ' + ymLabel(d.ym) + ' 관리비 고지서가 도착했습니다.\n\n' +
      '■ 대상: ' + d.b + ' ' + d.r + '호 ' + d.n + '님\n' +
      '■ 청구금액: ' + won(d.tot) + '원\n' +
      (useParts.length ? '■ 사용량: ' + useParts.join(' · ') + '\n' : '') +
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

  /* ---------- QR · 어르신 은행 납부용 인쇄 문서 ---------- */
  function qrDataUrl(text) {
    if (!text || !window.qrcode) return '';
    try {
      const q = window.qrcode(0, 'L');
      q.addData(text);
      q.make();
      return q.createDataURL(4, 8);
    } catch (e) {
      console.warn('QR 생성 실패', e);
      return '';
    }
  }

  function buildPrintDocHtml(d, link) {
    const total = Math.max(0, Number(d.tot) || 0);
    const items = Array.isArray(d.it) ? d.it : [];
    const due = prettyDue(d.due);
    const wu = usageVal(d.wu), eu = usageVal(d.eu);
    const giro = String(d.gn || '').replace(/\D/g, '');
    const cnum = String(d.cn || '');
    const chk = String(d.gc || '');
    const qr = qrDataUrl(link || buildBillLink(d));
    const depositor = (d.r ? d.r + '호 ' : '') + (d.n || '');
    const row = function (label, value, cls) {
      return '<div class="pd-brow"><span>' + esc(label) + '</span><b class="' + (cls || '') + '">' + esc(value || '-') + '</b></div>';
    };
    const stText = d.st === 'paid' ? ' · <b class="pd-paid">납부완료</b>' : d.st === 'partial' ? ' · 부분납 ' + won(d.pd) + '원' : '';

    const itemRows = (items.length ? items : [['청구 내역', total]]).map(function (x) {
      return '<tr><td>' + esc(x[0]) + '</td><td>' + won(x[1]) + '원</td></tr>';
    }).join('');

    let ocrZone = '';
    if (giro) {
      ocrZone = '<div class="pd-ocr-wrap">' +
        '<div class="pd-ocr-main">' +
          '<div class="pd-ocr-line">' + esc(giro + ' ' + cnum + ' ' + String(total) + ' ' + chk) + '</div>' +
          '<div class="pd-ocr-caption">지로번호 ' + esc(giro) + ' · 고객조회번호(동호수) ' + esc(cnum) + ' · 금액 ' + esc(String(total)) + ' · 검증번호 ' + esc(chk) + '</div>' +
          '<div class="pd-ocr-hint">은행 ATM 공과금 수납기에서 위 숫자줄 또는 QR을 스캔하면 바로 납부됩니다.</div>' +
        '</div>' +
        (qr ? '<div class="pd-qr-box"><img class="pd-qr" alt="스마트 고지서 QR" src="' + qr + '"><span>스마트 고지서</span></div>' : '') +
      '</div>';
    } else {
      ocrZone = '<div class="pd-ocr-wrap">' +
        '<div class="pd-ocr-main">' +
          '<div class="pd-slip-title">스마트 고지서 QR</div>' +
          '<div class="pd-ocr-hint">휴대폰 카메라로 QR을 찍으면 모바일 고지서와 계좌번호 복사 버튼이 열립니다.</div>' +
          '<div class="pd-ocr-note">※ ATM 공과금 수납기 스캔은 업체 설정에 금융결제원 지로번호 등록 시 활성화됩니다.</div>' +
        '</div>' +
        (qr ? '<div class="pd-qr-box"><img class="pd-qr" alt="스마트 고지서 QR" src="' + qr + '"><span>스마트 고지서</span></div>' : '') +
      '</div>';
    }

    return '<div class="print-doc">' +
      '<div class="pd-head">' +
        '<div class="pd-co">' + esc(d.co || '관리업체') + '</div>' +
        '<div class="pd-h1">관리비 납부 고지서</div>' +
        '<div class="pd-ym">' + esc(ymLabel(d.ym)) + '분 · 납부기한 ' + esc(due) + stText + '</div>' +
      '</div>' +
      '<div class="pd-target">' +
        '<div class="pd-room">' + esc(d.b || '') + ' <b>' + esc(d.r || '') + '호</b></div>' +
        '<div class="pd-name">' + esc(d.n || '') + ' 님</div>' +
      '</div>' +
      '<div class="pd-amount">' +
        '<div class="pd-amount-label">납부하실 금액</div>' +
        '<div class="pd-amount-num">' + won(total) + '<small>원</small></div>' +
      '</div>' +
      '<div class="pd-bank">' +
        '<div class="pd-bank-title">🏦 은행 창구 납부용 — 이 종이를 창구에 그대로 보여 주세요</div>' +
        '<div class="pd-bank-grid">' +
          row('입금 은행', d.bn) +
          row('계좌번호', d.ba, 'pd-acc') +
          row('예금주', d.bh) +
          row('입금자명', depositor, 'pd-depositor') +
          row('청구금액', won(total) + ' 원', 'pd-amt') +
          row('납부기한', due) +
        '</div>' +
        '<div class="pd-elder">💡 어르신 안내: 입금하실 때 입금자명은 <b>' + esc(depositor) + '</b>으로 적어 주세요. 모르시면 이 종이를 은행 직원에게 그대로 보여 주세요.</div>' +
      '</div>' +
      '<table class="pd-items"><tbody>' + itemRows + '</tbody><tfoot><tr><td>합계</td><td>' + won(total) + '원</td></tr></tfoot></table>' +
      ((wu != null || eu != null)
        ? '<div class="pd-usage">' +
            '<div class="pd-usage-title">이번 달 사용량</div>' +
            (wu != null ? '<div class="pd-usage-row"><span>수도</span><b>' + fmtUsage(wu) + ' ㎥</b></div>' : '') +
            (eu != null ? '<div class="pd-usage-row"><span>전기</span><b>' + fmtUsage(eu) + ' kWh</b></div>' : '') +
          '</div>'
        : '') +
      '<div class="pd-ocr-zone">' +
        '<div class="pd-ocr-title">은행 수납용 OCR · QR 영역</div>' +
        ocrZone +
      '</div>' +
      (d.memo ? '<div class="pd-memo">' + esc(d.memo) + '</div>' : '') +
      '<div class="pd-foot">문의처 ' + esc(d.co || '') + (d.tel ? ' · ' + esc(d.tel) : '') + '</div>' +
    '</div>';
  }

  function printBillHTML(payload, link) {
    let pa = document.getElementById('printArea');
    if (!pa) { pa = document.createElement('div'); pa.id = 'printArea'; document.body.appendChild(pa); }
    pa.innerHTML = buildPrintDocHtml(payload, link);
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
    tenantSelected: {},
    billYm: currentYm(),
    billBuilding: 'all',
    billSelected: {},
    excelTab: 'tenants',
    excelImportSrc: 'file',
    excelPasteText: ''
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
    if (billParam) {
      // 세입자 스마트 고지서 화면은 로그인 없이 링크만으로 열립니다.
      const admin = document.getElementById('adminRoot');
      if (admin) admin.hidden = true;
      const lr = document.getElementById('landingRoot');
      if (lr) lr.hidden = true;
      bootTenantMode(billParam);
      return;
    }
    cloudInitClient();
    const isOps = params.get('admin') === '1';
    if (sb) {
      sb.auth.getSession().then(function (res) {
        const sess = res && res.data && res.data.session;
        if (isOps) { bootOps(sess); return; }
        if (sess && sess.user) cloudResume(sess);
        else showLanding();
      }).catch(function (err) {
        console.warn('세션 확인 실패', err);
        if (isOps) showOpsLogin(); else showLanding();
      });
    } else if (isOps) {
      showOpsLogin('서버 설정을 불러오지 못했습니다.');
    } else {
      showLanding();
    }
  }

  /* 관리자 화면 공통 UI 바인딩 (데모·클라우드 공용, 1회만) */
  function initAdminUI() {
    if (adminUIReady) return;
    adminUIReady = true;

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

    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', cloudLogout);
    const switchBtn = document.getElementById('companySwitchBtn');
    if (switchBtn) switchBtn.addEventListener('click', openCompanySwitchModal);
    const cloudLoginBtn = document.getElementById('cloudLoginBtn');
    if (cloudLoginBtn) cloudLoginBtn.addEventListener('click', goLanding);
  }

  function resetUiForState() {
    ui.tab = 'dashboard';
    ui.tenantBuilding = 'all'; ui.tenantSearch = ''; ui.tenantShowMoved = false; ui.tenantSelected = {};
    ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
    ui.billYm = currentYm();
    ui.billSelected = {};
  }

  /* ---------- 데모 체험 모드 (로그인 없이 · localStorage) ---------- */
  function enterDemo() {
    appMode = 'demo';
    const first = !loadState();
    if (first) { state = buildSampleState(); save(); }
    const lr = document.getElementById('landingRoot');
    if (lr) lr.hidden = true;
    const admin = document.getElementById('adminRoot');
    admin.hidden = false;
    initAdminUI();
    resetUiForState();
    const created = ensureBillsForMonth(currentYm());
    if (created) save();
    updateModeChrome();
    render();
    showToast('🧪 데모 체험 모드로 들어왔습니다. (가상 샘플 데이터)', 'success');
  }

  /* 데모 모드에서 정식판 로그인 화면으로 복귀 */
  function goLanding() {
    cloudUnsubscribe();
    appMode = 'landing';
    state = null;
    const admin = document.getElementById('adminRoot');
    if (admin) admin.hidden = true;
    landing.tab = 'login'; landing.notice = ''; landing.busy = false;
    showLanding();
  }

  /* ============================================================
     7-B. 진입 화면 (로그인 · 새 업체 시작 · 초대 코드 합류 · 데모)
     ============================================================ */
  function showLanding(notice) {
    appMode = 'landing';
    cloudUnsubscribe();
    const admin = document.getElementById('adminRoot');
    if (admin) admin.hidden = true;
    const lr = document.getElementById('landingRoot');
    if (!lr) return;
    lr.hidden = false;
    landing.notice = notice || '';
    renderLanding();
  }

  function renderLanding() {
    const lr = document.getElementById('landingRoot');
    if (!lr) return;
    const tab = landing.tab;
    landing.btnText = tab === 'login' ? '☁️ 로그인' : tab === 'signup' ? '🚀 새 업체 시작하기' : '🤝 초대 코드로 합류하기';
    const field = function (id, label, type, ph, ac, extra) {
      return '<label class="auth-field"><span>' + label + '</span><input id="' + id + '" class="input" type="' + (type || 'text') + '" placeholder="' + esc(ph || '') + '" autocomplete="' + (ac || 'off') + '"' + (extra || '') + '></label>';
    };
    let fields = '';
    let btnText = '로그인';
    let hint = '';
    if (tab === 'login') {
      fields = field('authEmail', '이메일', 'email', 'company@example.com', 'username') +
        field('authPassword', '비밀번호', 'password', '비밀번호', 'current-password');
      btnText = '☁️ 로그인';
      hint = '가입할 때 쓴 이메일·비밀번호로 로그인하면 내 업체 데이터를 클라우드에서 그대로 불러옵니다.';
    } else if (tab === 'signup') {
      fields = field('authCompany', '관리업체명 *', 'text', '예: 한빛주택관리', 'organization') +
        field('authEmail', '대표 이메일 *', 'email', 'company@example.com', 'username') +
        field('authPassword', '비밀번호 * (6자 이상)', 'password', '6자 이상', 'new-password') +
        field('authPassword2', '비밀번호 확인 *', 'password', '다시 입력', 'new-password');
      btnText = '🚀 새 업체 시작하기';
      hint = '업체를 새로 만들면 1일(24시간) 무료 체험이 시작되고, 빈 업체 공간이 열리며 내가 대표가 됩니다. 직원은 업체 설정에 표시된 8자리 초대 코드로 합류합니다.';
    } else {
      fields = field('authCode', '직원 초대 코드 * (8자리)', 'text', '예: 1A2B3C4D', 'off', ' maxlength="12" style="text-transform:uppercase;letter-spacing:.12em;font-weight:800"') +
        field('authEmail', '이메일 *', 'email', 'company@example.com', 'username') +
        field('authPassword', '비밀번호 * (6자 이상)', 'password', '6자 이상', 'new-password') +
        field('authPassword2', '비밀번호 확인 *', 'password', '다시 입력', 'new-password');
      btnText = '🤝 초대 코드로 합류하기';
      hint = '같은 업체 직원이 업체 설정 화면에 표시된 8자리 초대 코드를 입력하면, 그 업체 데이터를 함께 사용합니다. 가입된 이메일이면 같은 비밀번호로 로그인 후 합류됩니다.';
    }

    lr.innerHTML = '' +
      '<div class="landing">' +
        '<header class="landing-top">' +
          '<div class="landing-brand">' +
            '<div class="brand-logo" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11 12 3l9 8"/><path d="M5 10v10h14V10"/><rect x="10" y="14" width="4" height="6"/></svg></div>' +
            '<div class="brand-text"><b>빌라매니저</b><small>다가구 주택관리 · 스마트 고지서</small></div>' +
          '</div>' +
          '<span class="landing-pill">☁️ 정식 클라우드 SaaS</span>' +
        '</header>' +
        '<main class="landing-main">' +
          '<section class="landing-hero">' +
            '<span class="hero-badge">정식 버전 v2 · 업체별 로그인 · 클라우드 동기화</span>' +
            '<h1>빌라매니저 <span>정식판</span></h1>' +
            '<p class="hero-sub">다가구·빌라 관리업체를 위한 <b>세입자 관리 · 관리비 1/N 정산 · 스마트 고지서 · 엑셀 이관 · 영수증 OCR</b>을 한 곳에서. 이제 업체별 계정으로 로그인하면 PC·스마트폰 어디서나 같은 데이터로 일합니다.</p>' +
            '<ul class="hero-feats">' +
              '<li><i>☁️</i><div><b>클라우드 DB 자동 저장</b><span>세입자·청구·수납 내역이 실시간으로 동기화되어 다른 PC·스마트폰에서도 그대로 보입니다.</span></div></li>' +
              '<li><i>👥</i><div><b>업체별 공간 + 직원 초대 코드</b><span>업체마다 데이터가 완전히 분리되고, 초대 코드를 아는 같은 업체 직원만 함께 사용합니다.</span></div></li>' +
              '<li><i>🧾</i><div><b>기존 기능 100% 그대로</b><span>엑셀 이관, 1/N 균등 배분, 수납률 대시보드, 스마트 고지서(PNG·지로 OCR·QR), 어르신 큰 글씨 인쇄, 영수증 OCR, 엑셀/JSON 백업.</span></div></li>' +
            '</ul>' +
          '</section>' +
          '<section class="landing-panels">' +
            '<div class="landing-card cloud-card">' +
              '<div class="lc-head"><span class="lc-ico">☁️</span><div><h2>정식 클라우드판</h2><p>이메일로 로그인하거나, 새 업체를 만들거나, 초대 코드로 합류하세요.</p></div></div>' +
              '<div class="auth-tabs" role="tablist">' +
                '<button type="button" data-auth-tab="login" class="' + (tab === 'login' ? 'active' : '') + '">로그인</button>' +
                '<button type="button" data-auth-tab="signup" class="' + (tab === 'signup' ? 'active' : '') + '">새 업체 시작</button>' +
                '<button type="button" data-auth-tab="join" class="' + (tab === 'join' ? 'active' : '') + '">초대 코드로 합류</button>' +
              '</div>' +
              '<form id="authForm" class="auth-form" novalidate>' +
                fields +
                '<div id="authError" class="form-error" ' + (landing.notice ? '' : 'hidden') + '>' + esc(landing.notice || '') + '</div>' +
                '<button type="submit" id="authSubmit" class="btn primary block lg"' + (landing.busy ? ' disabled' : '') + '>' + (landing.busy ? '처리 중…' : btnText) + '</button>' +
              '</form>' +
              '<p class="auth-hint">' + hint + '</p>' +
              '<p class="lc-note">🔒 업체 데이터는 업체 전용 클라우드 DB에 저장되며, 데이터베이스 보안 정책(RLS)으로 같은 업체 직원만 읽고 쓸 수 있습니다.</p>' +
            '</div>' +
            '<div class="landing-card demo-card">' +
              '<div class="lc-head"><span class="lc-ico">🧪</span><div><h2>데모 체험</h2><p>로그인 없이 가상 샘플 데이터로 모든 기능을 바로 둘러보세요.</p></div></div>' +
              '<ul class="demo-list">' +
                '<li>가상 업체 <b>(주)한빛주택관리</b> · 건물 2동(해오름빌 8세대 · 다온빌리지 6세대)</li>' +
                '<li>대시보드 · 엑셀 이관 · 1/N 배분 · 스마트 고지서 · OCR · 큰 글씨 인쇄 전부 체험</li>' +
                '<li>영업 시연용으로 그대로 사용할 수 있습니다 (데이터는 이 브라우저에만 저장)</li>' +
              '</ul>' +
              '<button type="button" id="demoEnterBtn" class="btn block lg demo-btn">🧪 데모 체험하기 (로그인 없이)</button>' +
              '<p class="lc-note">샘플의 이름·연락처·계좌·건물은 모두 가상의 값입니다.</p>' +
            '</div>' +
          '</section>' +
        '</main>' +
        '<footer class="landing-foot">빌라매니저 — 다가구 주택관리 &amp; 스마트 고지서 · 정식 클라우드판<a class="landing-pc-link" href="https://github.com/somo0617-bit/villa-manager/releases/latest" target="_blank" rel="noopener">💻 Windows PC 설치판 다운로드</a><a class="landing-ops-link" href="?admin=1">🛠️ 운영자 콘솔</a></footer>' +
      '</div>';

    lr.querySelectorAll('[data-auth-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        landing.tab = b.dataset.authTab; landing.notice = ''; landing.busy = false; renderLanding();
        const first = lr.querySelector('.auth-field input');
        if (first) { try { first.focus(); } catch (e) { /* noop */ } }
      });
    });
    const demoBtn = lr.querySelector('#demoEnterBtn');
    if (demoBtn) demoBtn.addEventListener('click', enterDemo);
    const form = lr.querySelector('#authForm');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); submitAuth(); });
  }

  function authErr(msg) {
    const box = document.getElementById('authError');
    if (box) { box.hidden = false; box.textContent = msg; }
  }
  function setAuthBusy(b) {
    landing.busy = b;
    const btn = document.getElementById('authSubmit');
    if (btn) { btn.disabled = b; btn.textContent = b ? '처리 중…' : (landing.btnText || '로그인'); }
  }
  function mapAuthError(err) {
    const m = String((err && (err.message || err.error_description || err.msg)) || err || '');
    if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 올바르지 않습니다.';
    if (/Email not confirmed/i.test(m)) return '이메일 인증이 필요합니다.';
    if (/User already registered|already been registered|already exists/i.test(m)) return '이미 가입된 이메일입니다. "로그인" 탭에서 로그인하거나, 초대 코드로 합류해 주세요.';
    if (/Password should be at least/i.test(m)) return '비밀번호는 6자 이상이어야 합니다.';
    if (/Unable to validate email address|invalid email/i.test(m)) return '이메일 형식을 확인해 주세요.';
    if (/INVITE_CODE_NOT_FOUND/.test(m)) return '초대 코드를 찾을 수 없습니다. 업체 설정에 표시된 8자리 코드를 확인해 주세요.';
    if (/INVITE_CODE_REQUIRED/.test(m)) return '초대 코드를 입력해 주세요.';
    if (/COMPANY_NAME_REQUIRED/.test(m)) return '관리업체명을 입력해 주세요.';
    if (/NOT_AUTHENTICATED/.test(m)) return '로그인이 필요합니다. 다시 시도해 주세요.';
    if (/Failed to fetch|NetworkError|Load failed|fetch/i.test(m)) return '네트워크 오류입니다. 인터넷 연결을 확인하고 다시 시도해 주세요.';
    if (/rate limit|too many/i.test(m)) return '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.';
    return '오류: ' + (m || '알 수 없는 오류');
  }
  function authVal(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }

  async function submitAuth() {
    if (landing.busy || !sb) return;
    const tab = landing.tab;
    const email = authVal('authEmail');
    const pwEl = document.getElementById('authPassword');
    const pw = pwEl ? pwEl.value : '';
    const pw2El = document.getElementById('authPassword2');
    const pw2 = pw2El ? pw2El.value : '';
    const company = authVal('authCompany');
    const code = authVal('authCode').toUpperCase().replace(/\s+/g, '');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { authErr('이메일을 올바르게 입력해 주세요.'); return; }
    if (pw.length < 6) { authErr('비밀번호는 6자 이상으로 입력해 주세요.'); return; }
    if (tab !== 'login' && pw !== pw2) { authErr('비밀번호 확인이 일치하지 않습니다.'); return; }
    if (tab === 'signup' && !company) { authErr('관리업체명을 입력해 주세요.'); return; }
    if (tab === 'join' && code.length < 4) { authErr('초대 코드를 입력해 주세요.'); return; }

    setAuthBusy(true);
    const fail = function (err) { setAuthBusy(false); authErr(mapAuthError(err)); };
    try {
      if (tab === 'login') {
        const r = await sb.auth.signInWithPassword({ email: email, password: pw });
        if (r.error) { fail(r.error); return; }
        await cloudResume(r.data.session);
        return;
      }
      // 새 업체 시작 / 초대 코드 합류: 가입(또는 기존 이메일이면 로그인) 후 RPC로 업체 생성·합류
      let session = null;
      const su = await sb.auth.signUp({ email: email, password: pw });
      if (su.error) {
        if (/already/i.test(String(su.error.message || ''))) {
          const si = await sb.auth.signInWithPassword({ email: email, password: pw });
          if (si.error) { fail(si.error); return; }
          session = si.data.session;
        } else { fail(su.error); return; }
      } else {
        session = su.data && su.data.session;
        if (!session) {
          const si = await sb.auth.signInWithPassword({ email: email, password: pw });
          if (si.error) { setAuthBusy(false); authErr('가입 확인 메일이 발송되었습니다. 메일 인증 후 로그인해 주세요.'); return; }
          session = si.data.session;
        }
      }
      if (!session || !session.user) { setAuthBusy(false); authErr('로그인 세션을 만들지 못했습니다. 다시 시도해 주세요.'); return; }
      cloud.user = session.user;
      cloud.email = session.user.email || email;
      if (tab === 'signup') {
        const rpc = await sb.rpc('create_company_and_join', { p_name: company });
        if (rpc.error) { fail(rpc.error); return; }
        await cloudResume(session, { companyId: rpc.data && rpc.data.id, message: '새 업체 "' + company + '"를 만들었습니다. 빈 업체 공간에서 바로 시작하세요!' });
      } else {
        const rpc = await sb.rpc('join_company_by_invite_code', { p_code: code });
        if (rpc.error) { fail(rpc.error); return; }
        await cloudResume(session, { companyId: rpc.data && rpc.data.id, message: '"' + ((rpc.data && rpc.data.name) || '') + '" 업체에 합류했습니다. 같은 업체 데이터를 함께 사용합니다.' });
      }
    } catch (err) {
      console.error(err);
      fail(err);
    }
  }

  /* ============================================================
     7-C. 클라우드 모드 — 인증 · 동기화 · 실시간 반영
     ============================================================ */
  function cloudInitClient() {
    if (sb || !IS_CLOUD_CFG) return sb;
    try {
      sb = window.supabase.createClient(window.VM_CONFIG.SUPABASE_URL, window.VM_CONFIG.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'villa-manager.auth.v1' }
      });
    } catch (e) {
      console.error('Supabase 초기화 실패', e);
      sb = null;
    }
    return sb;
  }

  function numVal(v) { const n = Number(v); return isFinite(n) ? n : 0; }
  function dateVal(v) { return v == null ? '' : String(v).slice(0, 10); }

  async function cloudLoadMemberships(userId) {
    const r = await sb.from('company_members')
      .select('role, company_id, companies(id, name, invite_code)')
      .eq('user_id', userId);
    if (r.error) throw r.error;
    const map = {};
    (r.data || []).forEach(function (m) {
      if (!m.companies) return;
      const id = m.company_id;
      if (!map[id] || m.role === 'owner') map[id] = { company_id: id, role: m.role, name: m.companies.name, invite_code: m.companies.invite_code };
    });
    cloud.memberships = Object.keys(map).map(function (k) { return map[k]; });
    return cloud.memberships;
  }

  async function cloudResume(session, opts) {
    cloud.user = session && session.user;
    cloud.email = (cloud.user && cloud.user.email) || '';
    try {
      await cloudLoadMemberships(cloud.user.id);
    } catch (err) {
      console.error('멤버십 조회 실패', err);
      setAuthBusy(false);
      showLanding(mapAuthError(err));
      return;
    }
    if (!cloud.memberships.length) {
      setAuthBusy(false);
      landing.tab = 'signup';
      landing.notice = '이 이메일은 아직 어느 업체에도 속해 있지 않습니다. "새 업체 시작"으로 업체를 만들거나, "초대 코드로 합류" 탭에서 기존 업체에 들어가세요.';
      renderLanding();
      return;
    }
    if (opts && opts.companyId && !cloud.memberships.some(function (m) { return m.company_id === opts.companyId; })) {
      try { await cloudLoadMemberships(cloud.user.id); } catch (e) { /* noop */ }
    }
    let cid = (opts && opts.companyId) || null;
    if (!cid) { try { cid = localStorage.getItem(CLOUD_COMPANY_KEY); } catch (e) { /* noop */ } }
    if (!cid || !cloud.memberships.some(function (m) { return m.company_id === cid; })) cid = cloud.memberships[0].company_id;
    await cloudEnter(cid, opts);
  }

  async function cloudEnter(cid, opts) {
    appMode = 'cloud';
    cloud.remoteAsAdmin = false;
    cloud.companyId = cid;
    cloud.ready = false;
    const opsR = document.getElementById('opsRoot');
    if (opsR) opsR.hidden = true;
    opsUnsubscribe();
    try { localStorage.setItem(CLOUD_COMPANY_KEY, cid); } catch (e) { /* noop */ }
    const m = (cloud.memberships || []).find(function (x) { return x.company_id === cid; });
    cloud.role = m ? m.role : 'member';
    landing.busy = false;
    const lr = document.getElementById('landingRoot');
    if (lr) lr.hidden = true;
    const admin = document.getElementById('adminRoot');
    admin.hidden = false;
    initAdminUI();
    const view = document.getElementById('view');
    if (view) view.innerHTML = '<div class="card cloud-loading"><div class="spinner"></div><b>☁️ 클라우드에서 업체 데이터를 불러오는 중…</b><span>잠시만 기다려 주세요.</span></div>';
    try {
      await cloudPullAll({ initial: true });
    } catch (err) {
      console.error('클라우드 불러오기 실패', err);
      if (view) view.innerHTML = '<div class="card cloud-loading"><b>⚠️ 업체 데이터를 불러오지 못했습니다</b><span>' + esc(String(err && err.message ? err.message : err)) + '</span><button type="button" class="btn primary" id="cloudRetryLoad">다시 시도</button></div>';
      const rb = document.getElementById('cloudRetryLoad');
      if (rb) rb.addEventListener('click', function () { cloudEnter(cid, opts); });
      updateModeChrome();
      return;
    }
    cloud.ready = true;
    await loadActiveNotices();
    await loadSupportTickets();
    resetUiForState();
    if (!companyBlocked()) {
      const created = ensureBillsForMonth(currentYm());
      if (created) save();
    }
    updateModeChrome();
    cloudSubscribe();
    render();
    if (opts && opts.message) showToast(opts.message, 'success');
  }

  function cloudAttachMeta() {
    if (!isCloud() || !state) return;
    state.meta = Object.assign({}, state.meta || {}, {
      cloud: true,
      inviteCode: (cloud.company && cloud.company.invite_code) || (state.meta && state.meta.inviteCode) || '',
      role: cloud.role,
      companyId: cloud.companyId
    });
  }

  function isUuidStr(s) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || '')); }
  /* 데모·백업 파일에서 온 비-UUID id를 클라우드용 UUID로 바꾸고 참조를 재매핑 (JSON 복원용) */
  function cloudReassignIds(st) {
    if (!window.crypto || typeof window.crypto.randomUUID !== 'function') return;
    const bmap = {};
    const tmap = {};
    st.buildings.forEach(function (b) { if (!isUuidStr(b.id)) { const nid = window.crypto.randomUUID(); bmap[b.id] = nid; b.id = nid; } });
    st.tenants.forEach(function (t) {
      if (bmap[t.buildingId]) t.buildingId = bmap[t.buildingId];
      if (!isUuidStr(t.id)) { const nid = window.crypto.randomUUID(); tmap[t.id] = nid; t.id = nid; }
    });
    const nb = {};
    Object.keys(st.bills).forEach(function (k) { const p = k.split('|'); nb[p[0] + '|' + (tmap[p[1]] || p[1])] = st.bills[k]; });
    st.bills = nb;
    const na = {};
    Object.keys(st.allocations).forEach(function (k) { const p = k.split('|'); na[p[0] + '|' + (bmap[p[1]] || p[1])] = st.allocations[k]; });
    st.allocations = na;
  }

  async function cloudPullAll(opts) {
    if (!sb || !cloud.companyId) throw new Error('not in cloud');
    const cid = cloud.companyId;
    const seq = ++cloud.pullSeq;
    const res = await Promise.all([
      sb.from('companies').select('*').eq('id', cid).maybeSingle(),
      sb.from('buildings').select('*').eq('company_id', cid),
      sb.from('tenants').select('*').eq('company_id', cid),
      sb.from('bills').select('*').eq('company_id', cid),
      sb.from('allocations').select('*').eq('company_id', cid),
      sb.from('settings_meta').select('*').eq('company_id', cid).in('key', ['settings', 'usage', 'send_config', 'send_logs'])
    ]);
    for (let i = 0; i < res.length; i++) { if (res[i] && res[i].error) throw res[i].error; }
    if (seq !== cloud.pullSeq) return false;
    if (!res[0].data) throw new Error('업체 정보를 찾을 수 없습니다. (권한이 없거나 삭제된 업체)');
    const co = res[0].data;
    cloud.company = co;
    const extra = ((res[5].data || []).find(function (m) { return m.key === 'settings'; }) || {}).value || {};
    // 수도량·전기사용량은 설비 변경 없이 settings_meta(key='usage') JSON에 저장됩니다.
    const usageMap = ((res[5].data || []).find(function (m) { return m.key === 'usage'; }) || {}).value || {};
    // 문자·알림톡 발송 설정/이력도 기존 settings_meta 테이블에 key='send_config' · key='send_logs'로 저장됩니다.
    const sendCfgRow = (res[5].data || []).find(function (m) { return m.key === 'send_config'; });
    const sendLogsRow = (res[5].data || []).find(function (m) { return m.key === 'send_logs'; });
    const pullMeta = {};
    if (sendCfgRow && sendCfgRow.value && typeof sendCfgRow.value === 'object' && !Array.isArray(sendCfgRow.value)) pullMeta.sendConfig = normalizeSendConfig(sendCfgRow.value);
    if (sendLogsRow && Array.isArray(sendLogsRow.value)) pullMeta.sendLogs = sendLogsRow.value.slice(-SEND_LOG_LIMIT);
    const settings = {
      companyName: co.name || '',
      contact: co.phone || '',
      bankName: co.bank_name || '',
      accountNo: co.account_no || '',
      accountHolder: co.account_holder || '',
      giroNo: co.giro_no || '',
      dueType: extra.dueType === 'day' ? 'day' : 'eom',
      dueDay: Number(extra.dueDay) || 25,
      billMemo: co.notice_note || ''
    };
    const buildings = (res[1].data || []).map(function (b) { return { id: b.id, name: b.name || '', address: b.address || '' }; });
    const tenants = (res[2].data || []).map(function (t) {
      return {
        id: t.id, buildingId: t.building_id || '', room: t.unit || '', name: t.name || '', phone: t.phone || '',
        deposit: numVal(t.deposit), rent: numVal(t.rent), baseFee: numVal(t.base_fee),
        leaseStart: dateVal(t.contract_start), leaseEnd: dateVal(t.contract_end),
        status: t.status === '퇴실' ? '퇴실' : '입주', memo: t.memo || ''
      };
    });
    const bills = {};
    (res[3].data || []).forEach(function (b) {
      const u = usageMap[b.month + '|' + b.tenant_id] || {};
      bills[b.month + '|' + b.tenant_id] = {
        items: {
          base: numVal(b.base_fee), water: numVal(b.water), electric: numVal(b.electricity), internet: numVal(b.internet),
          parking: numVal(b.parking), cleaning: numVal(b.cleaning), other: numVal(b.etc_fee)
        },
        status: (b.status === 'paid' || b.status === 'partial') ? b.status : 'unpaid',
        paid: numVal(b.paid_amount),
        waterUsage: usageVal(u.w),
        elecUsage: usageVal(u.e)
      };
    });
    const allocations = {};
    (res[4].data || []).forEach(function (a) {
      if (!a.building_id) return;
      allocations[a.month + '|' + a.building_id] = {
        water: numVal(a.water), electric: numVal(a.electricity), cleaning: numVal(a.cleaning),
        appliedAt: a.applied_at || '', units: Number(a.units) || 0
      };
    });
    state = normalizeState({ settings: settings, buildings: buildings, tenants: tenants, bills: bills, allocations: allocations, meta: pullMeta });
    cloudAttachMeta();
    cloud.lastSynced = cloudSnapshot(state);
    cloud.status = 'synced';
    cloud.error = '';
    cloud.lastSyncAt = Date.now();
    cloud.errorToastShown = false;
    cloudUpdateBadge();
    if (!opts || !opts.initial) {
      const ae = document.activeElement;
      const viewEl = document.getElementById('view');
      const editing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && viewEl && viewEl.contains(ae);
      renderUiLight();
      if (!editing) render();
    }
    return true;
  }

  function renderUiLight() {
    const chip = document.getElementById('companyChip');
    if (chip && state) chip.textContent = state.settings.companyName || '업체명 미설정';
    const sw = document.getElementById('companySwitchBtn');
    if (sw && state) { sw.textContent = '🏢 업체 전환'; sw.title = (state.settings.companyName || '내 업체') + ' · 업체 전환 / 새 업체 / 초대 코드 합류'; }
    cloudUpdateBadge();
  }

  /* 현재 로컬 상태를 DB 행 스냅샷(문자열 해시 역할)으로 변환 */
  function cloudSnapshot(st) {
    const cid = cloud.companyId;
    const snap = { companies: '', settings: '', buildings: {}, tenants: {}, bills: {}, allocations: {}, usage: '', sendConfig: '', sendLogs: '' };
    if (!st) return snap;
    snap.companies = JSON.stringify({
      name: st.settings.companyName || '', phone: st.settings.contact || '',
      bank_name: st.settings.bankName || '', account_no: st.settings.accountNo || '',
      account_holder: st.settings.accountHolder || '', giro_no: st.settings.giroNo || '',
      notice_note: st.settings.billMemo || ''
    });
    snap.settings = JSON.stringify({ dueType: st.settings.dueType === 'day' ? 'day' : 'eom', dueDay: Number(st.settings.dueDay) || 25 });
    const bName = {};
    st.buildings.forEach(function (b) { bName[b.id] = b.name || ''; });
    st.buildings.forEach(function (b) {
      snap.buildings[b.id] = JSON.stringify({ id: b.id, company_id: cid, name: b.name || '', address: b.address || '' });
    });
    const tById = {};
    st.tenants.forEach(function (t) {
      tById[t.id] = t;
      snap.tenants[t.id] = JSON.stringify({
        id: t.id, company_id: cid,
        building_id: (t.buildingId && bName[t.buildingId] != null) ? t.buildingId : null,
        building: bName[t.buildingId] || '',
        unit: String(t.room == null ? '' : t.room), name: t.name || '', phone: t.phone || '',
        contract_start: t.leaseStart || null, contract_end: t.leaseEnd || null,
        base_fee: Number(t.baseFee) || 0, deposit: Number(t.deposit) || 0, rent: Number(t.rent) || 0,
        status: t.status === '퇴실' ? '퇴실' : '입주', memo: t.memo || ''
      });
    });
    Object.keys(st.bills).forEach(function (k) {
      const p = String(k).split('|'); const ym = p[0], tid = p[1];
      const t = tById[tid]; if (!t) return;
      const bill = st.bills[k]; const it = (bill && bill.items) || {};
      snap.bills[k] = JSON.stringify({
        company_id: cid, tenant_id: tid, month: ym,
        building: bName[t.buildingId] || '', unit: String(t.room == null ? '' : t.room), tenant_name: t.name || '',
        base_fee: Number(it.base) || 0, water: Number(it.water) || 0, electricity: Number(it.electric) || 0,
        internet: Number(it.internet) || 0, parking: Number(it.parking) || 0, cleaning: Number(it.cleaning) || 0,
        etc_fee: Number(it.other) || 0,
        paid_amount: billPaidAmount(bill),
        status: bill && (bill.status === 'paid' || bill.status === 'partial') ? bill.status : 'unpaid'
      });
    });
    Object.keys(st.allocations).forEach(function (k) {
      const p = String(k).split('|'); const ym = p[0], bid = p[1];
      const a = st.allocations[k];
      if (!a || !st.buildings.some(function (b) { return b.id === bid; })) return;
      snap.allocations[k] = JSON.stringify({
        company_id: cid, month: ym, building_id: bid, building: bName[bid] || '',
        water: Number(a.water) || 0, electricity: Number(a.electric) || 0, cleaning: Number(a.cleaning) || 0,
        units: Number(a.units) || 0, applied_at: a.appliedAt || null
      });
    });
    // 세대별 수도량·전기사용량 — 기존 bills 스키마를 건드리지 않고 settings_meta(key='usage')에 한 줄 JSON으로 동기화
    const usageSnap = {};
    Object.keys(st.bills).sort().forEach(function (k) {
      const bill = st.bills[k];
      if (!bill) return;
      const wu = usageVal(bill.waterUsage), eu = usageVal(bill.elecUsage);
      if (wu == null && eu == null) return;
      usageSnap[k] = { w: wu, e: eu };
    });
    snap.usage = JSON.stringify(usageSnap);
    // 문자·알림톡 발송 설정/이력 — settings_meta(key='send_config' / 'send_logs') JSON
    snap.sendConfig = JSON.stringify(normalizeSendConfig(st.meta && st.meta.sendConfig));
    const sendLogs = (st.meta && Array.isArray(st.meta.sendLogs)) ? st.meta.sendLogs.slice(-SEND_LOG_LIMIT) : [];
    snap.sendLogs = JSON.stringify(sendLogs);
    return snap;
  }

  function cloudScheduleSync(delay) {
    if (appMode !== 'cloud' || !cloud.companyId || !cloud.ready) return;
    clearTimeout(cloud.syncTimer);
    cloud.status = 'syncing';
    cloudUpdateBadge();
    cloud.syncTimer = setTimeout(function () {
      cloud.syncTimer = null;
      cloudSyncNow();
    }, delay == null ? 450 : delay);
  }

  function cloudChunks(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  }
  function snapRows(snap, key, prevSnap) {
    const prev = prevSnap ? (prevSnap[key] || {}) : null;
    return Object.keys(snap[key]).filter(function (k) { return !prev || prev[k] !== snap[key][k]; }).map(function (k) { return JSON.parse(snap[key][k]); });
  }

  async function cloudSyncNow() {
    if (appMode !== 'cloud' || !cloud.companyId || !cloud.ready) return;
    if (cloud.syncing) { cloud.syncQueued = true; return; }
    clearTimeout(cloud.retryTimer);
    cloud.syncing = true;
    cloud.status = 'syncing';
    cloudUpdateBadge();
    let ok = false;
    try {
      let guard = 0;
      do {
        cloud.syncQueued = false;
        await cloudSyncPass();
        guard += 1;
      } while (cloud.syncQueued && guard < 5 && appMode === 'cloud');
      ok = true;
    } catch (err) {
      console.error('클라우드 동기화 실패', err);
      cloud.status = 'error';
      cloud.error = String((err && err.message) || err);
      cloudUpdateBadge();
      if (!cloud.errorToastShown) {
        cloud.errorToastShown = true;
        showToast('☁️ 동기화 오류: ' + cloud.error + ' — 잠시 후 자동으로 다시 시도합니다.', 'error');
      }
      cloud.retryTimer = setTimeout(function () { cloudSyncNow(); }, cloud.retryDelay);
    } finally {
      cloud.syncing = false;
      if (ok) {
        cloud.status = 'synced';
        cloud.error = '';
        cloud.lastSyncAt = Date.now();
        cloud.errorToastShown = false;
        cloudUpdateBadge();
      }
    }
  }

  async function cloudSyncPass() {
    const cid = cloud.companyId;
    const now = cloudSnapshot(state);
    const prev = cloud.lastSynced || { companies: '', settings: '', buildings: {}, tenants: {}, bills: {}, allocations: {}, usage: '', sendConfig: '', sendLogs: '' };

    // 1) 삭제 (하위 → 상위)
    const delBillKeys = Object.keys(prev.bills).filter(function (k) { return !(k in now.bills); });
    for (let i = 0; i < delBillKeys.length; i++) {
      const p = delBillKeys[i].split('|');
      const r = await sb.from('bills').delete().eq('company_id', cid).eq('tenant_id', p[1]).eq('month', p[0]);
      if (r.error) throw r.error;
    }
    const delAllocKeys = Object.keys(prev.allocations).filter(function (k) { return !(k in now.allocations); });
    for (let i = 0; i < delAllocKeys.length; i++) {
      const p = delAllocKeys[i].split('|');
      const r = await sb.from('allocations').delete().eq('company_id', cid).eq('building_id', p[1]).eq('month', p[0]);
      if (r.error) throw r.error;
    }
    const delTenantIds = Object.keys(prev.tenants).filter(function (id) { return !(id in now.tenants); });
    for (const ch of cloudChunks(delTenantIds, 100)) {
      const r = await sb.from('tenants').delete().eq('company_id', cid).in('id', ch);
      if (r.error) throw r.error;
    }
    const delBldIds = Object.keys(prev.buildings).filter(function (id) { return !(id in now.buildings); });
    for (const ch of cloudChunks(delBldIds, 100)) {
      const r = await sb.from('buildings').delete().eq('company_id', cid).in('id', ch);
      if (r.error) throw r.error;
    }

    // 2) 업서트 (상위 → 하위)
    for (const ch of cloudChunks(snapRows(now, 'buildings', prev), 200)) {
      const r = await sb.from('buildings').upsert(ch, { onConflict: 'id' });
      if (r.error) throw r.error;
    }
    for (const ch of cloudChunks(snapRows(now, 'tenants', prev), 200)) {
      const r = await sb.from('tenants').upsert(ch, { onConflict: 'id' });
      if (r.error) throw r.error;
    }
    for (const ch of cloudChunks(snapRows(now, 'bills', prev), 200)) {
      const r = await sb.from('bills').upsert(ch, { onConflict: 'tenant_id,month' });
      if (r.error) throw r.error;
    }
    for (const ch of cloudChunks(snapRows(now, 'allocations', prev), 200)) {
      const r = await sb.from('allocations').upsert(ch, { onConflict: 'company_id,month,building_id' });
      if (r.error) throw r.error;
    }

    // 3) 업체 정보 · 부가 설정
    if (prev.companies !== now.companies) {
      const row = JSON.parse(now.companies);
      const r = await sb.from('companies').update(row).eq('id', cid).select('id, name, invite_code, owner_id');
      if (r.error) throw r.error;
      if (r.data && r.data[0]) {
        cloud.company = Object.assign({}, cloud.company || {}, r.data[0]);
        if (state.meta) state.meta.inviteCode = r.data[0].invite_code || state.meta.inviteCode || '';
      }
    }
    if (prev.settings !== now.settings) {
      const r = await sb.from('settings_meta').upsert({ company_id: cid, key: 'settings', value: JSON.parse(now.settings) }, { onConflict: 'company_id,key' });
      if (r.error) throw r.error;
    }
    if (prev.usage !== now.usage) {
      const r = await sb.from('settings_meta').upsert({ company_id: cid, key: 'usage', value: JSON.parse(now.usage) }, { onConflict: 'company_id,key' });
      if (r.error) throw r.error;
    }
    if (prev.sendConfig !== now.sendConfig) {
      const r = await sb.from('settings_meta').upsert({ company_id: cid, key: 'send_config', value: JSON.parse(now.sendConfig) }, { onConflict: 'company_id,key' });
      if (r.error) throw r.error;
    }
    if (prev.sendLogs !== now.sendLogs) {
      const r = await sb.from('settings_meta').upsert({ company_id: cid, key: 'send_logs', value: JSON.parse(now.sendLogs) }, { onConflict: 'company_id,key' });
      if (r.error) throw r.error;
    }
    cloud.lastOwnWriteAt = Date.now();
    cloud.lastSynced = now;
  }

  /* ---------- 실시간 반영 (다른 PC·스마트폰의 변경) ---------- */
  function cloudUnsubscribe() {
    if (sb && cloud.channel) { try { sb.removeChannel(cloud.channel); } catch (e) { /* noop */ } }
    cloud.channel = null;
    clearTimeout(cloud.remoteTimer);
    clearTimeout(cloud.ticketTimer);
    clearTimeout(cloud.noticeTimer);
  }

  function cloudSubscribe() {
    cloudUnsubscribe();
    if (!sb || !cloud.companyId) return;
    const cid = cloud.companyId;
    let ch = sb.channel('vm-' + cid + '-' + Date.now());
    ['tenants', 'bills', 'buildings', 'allocations', 'settings_meta'].forEach(function (tb) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: tb, filter: 'company_id=eq.' + cid }, cloudOnRemote);
    });
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'companies', filter: 'id=eq.' + cid }, cloudOnRemote);
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'support_tickets', filter: 'company_id=eq.' + cid }, cloudOnTicketRemote);
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'system_notices' }, cloudOnNoticeRemote);
    cloud.channel = ch.subscribe();
  }

  function cloudOnTicketRemote() {
    if (appMode !== 'cloud' || !cloud.ready) return;
    clearTimeout(cloud.ticketTimer);
    cloud.ticketTimer = setTimeout(async function () {
      await loadSupportTickets();
      const box = document.getElementById('supportTicketList');
      if (box) box.innerHTML = supportTicketListHtml();
      const cnt = document.getElementById('supportTicketCount');
      if (cnt) cnt.textContent = String((cloud.tickets || []).length);
    }, 350);
  }

  function cloudOnNoticeRemote() {
    if (appMode !== 'cloud' || !cloud.ready) return;
    clearTimeout(cloud.noticeTimer);
    cloud.noticeTimer = setTimeout(async function () {
      await loadActiveNotices();
      if (ui.tab === 'dashboard' && !cloud.remoteAsAdmin) render();
    }, 350);
  }

  function cloudOnRemote() {
    if (appMode !== 'cloud' || !cloud.ready) return;
    if (Date.now() - cloud.lastOwnWriteAt < 2500) return; // 내 저장의 반향은 무시
    clearTimeout(cloud.remoteTimer);
    cloud.remoteTimer = setTimeout(function () { cloudRemoteRefresh(); }, 600);
  }

  async function cloudRemoteRefresh() {
    if (appMode !== 'cloud' || !cloud.ready) return;
    if (cloud.syncing || cloud.status === 'syncing') { cloud.remoteTimer = setTimeout(cloudRemoteRefresh, 800); return; }
    try { await cloudPullAll(); } catch (err) { console.warn('원격 변경 불러오기 실패', err); }
  }

  /* ---------- 모드 표시 · 헤더 ---------- */
  function cloudUpdateBadge() {
    const el = document.getElementById('modeBadge');
    if (!el) return;
    if (appMode === 'cloud' && cloud.remoteAsAdmin) {
      el.className = 'mode-badge remote';
      el.textContent = '🛠️ 원격지원 모드 · 실시간 동기화';
      el.title = '운영자가 업체의 원격지원 허용 하에 점검 중입니다.';
    } else if (appMode === 'cloud') {
      el.className = 'mode-badge cloud ' + (cloud.status || 'idle');
      el.textContent = cloud.status === 'syncing' ? '☁️ 클라우드 정식판 · 동기화 중…'
        : cloud.status === 'error' ? '☁️ 클라우드 정식판 · 동기화 오류'
          : cloud.status === 'synced' ? '☁️ 클라우드 정식판 · 동기화됨'
            : '☁️ 클라우드 정식판';
      el.title = cloud.lastSyncAt ? ('마지막 동기화 ' + new Date(cloud.lastSyncAt).toLocaleTimeString('ko-KR')) : '';
    } else if (appMode === 'demo') {
      el.className = 'mode-badge demo';
      el.textContent = '🧪 데모 체험 모드';
      el.title = '데이터는 이 브라우저에만 저장됩니다.';
    } else {
      el.className = 'mode-badge';
      el.textContent = '';
    }
  }

  function updateModeChrome() {
    const cloudOn = appMode === 'cloud';
    const demoOn = appMode === 'demo';
    const remote = cloudOn && !!cloud.remoteAsAdmin;
    cloudUpdateBadge();
    const sw = document.getElementById('companySwitchBtn');
    if (sw) sw.hidden = !cloudOn || remote;
    const lo = document.getElementById('logoutBtn');
    if (lo) lo.hidden = !cloudOn || remote;
    const cl = document.getElementById('cloudLoginBtn');
    if (cl) cl.hidden = !demoOn;
    renderRemoteBanner();
    const sn = document.getElementById('sidebarNoteText');
    if (sn) {
      sn.innerHTML = remote
        ? '🛠️ 운영자 원격지원 모드입니다.<br>업체가 원격지원을 끄면 이 화면의 데이터 접근도 즉시 차단됩니다.'
        : cloudOn
          ? '☁️ 업체 클라우드 DB에 자동 저장·동기화됩니다.<br>다른 PC·스마트폰에서 같은 계정으로 로그인하면 그대로 보입니다.'
          : '데이터는 이 브라우저에만 저장됩니다.<br>엑셀·JSON으로 언제든 백업하세요.';
    }
    const nb = document.getElementById('sidebarNoteBadge');
    if (nb) nb.textContent = remote ? '🛠️ 원격지원' : cloudOn ? '☁️ 클라우드 동기화' : '데모 · 서버비 0원';
    renderUiLight();
  }

  function renderRemoteBanner() {
    const el = document.getElementById('remoteBanner');
    if (!el) return;
    const on = appMode === 'cloud' && cloud.remoteAsAdmin && cloud.company;
    if (!on) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = '<span class="rb-tag">🛠️ 원격지원 모드</span>' +
      '<b>' + esc(cloud.company.name || '업체') + '</b>' +
      '<span class="rb-note">운영자가 이 업체 데이터를 점검·수정 중입니다 (업체 원격지원 허용 상태)</span>' +
      '<button type="button" class="btn sm" id="remoteExitBtn">← 운영자 콘솔로 돌아가기</button>';
    const b = el.querySelector('#remoteExitBtn');
    if (b) b.addEventListener('click', exitRemoteSupport);
  }

  /* ---------- 업체 전환 · 로그아웃 ---------- */
  function openCompanySwitchModal() {
    if (appMode !== 'cloud') return;
    const ms = cloud.memberships || [];
    const rows = ms.map(function (m) {
      const cur = m.company_id === cloud.companyId;
      return '<div class="switch-row' + (cur ? ' current' : '') + '">' +
        '<div><b>' + esc(m.name) + '</b><span class="small muted">' + (m.role === 'owner' ? '대표' : '직원') + ' · 초대 코드 ' + esc(m.invite_code || '') + (cur ? ' · 현재 업체' : '') + '</span></div>' +
        (cur ? '<span class="badge blue">사용 중</span>' : '<button type="button" class="btn sm primary" data-sw="' + esc(m.company_id) + '">전환</button>') +
        '</div>';
    }).join('');
    openModal({
      title: '업체 전환 · 계정',
      size: 'md',
      bodyHtml: '<div class="switch-info"><span>로그인 계정</span><b>' + esc(cloud.email || '') + '</b></div>' +
        '<h4 class="switch-h">내가 속한 업체</h4>' +
        '<div class="switch-list">' + (rows || '<p class="muted small">소속 업체가 없습니다.</p>') + '</div>' +
        '<h4 class="switch-h">새 업체 만들기</h4>' +
        '<div class="switch-new"><input id="swNewName" class="input" placeholder="새 관리업체명 (예: 한빛주택관리)">' +
        '<button type="button" class="btn" id="swNewBtn">＋ 업체 만들기</button></div>' +
        '<h4 class="switch-h">초대 코드로 다른 업체 합류</h4>' +
        '<div class="switch-new"><input id="swCode" class="input" placeholder="8자리 초대 코드" maxlength="12" style="text-transform:uppercase;letter-spacing:.08em">' +
        '<button type="button" class="btn" id="swJoinBtn">합류하기</button></div>' +
        '<div class="form-error" id="swError" hidden style="margin-top:10px"></div>',
      footerHtml: '<button class="btn ghost" type="button" data-close-modal>닫기</button><button class="btn danger-ghost" type="button" id="swLogout">로그아웃</button>',
      onMount: function (w) {
        const errBox = w.querySelector('#swError');
        const fail = function (e) { errBox.hidden = false; errBox.textContent = mapAuthError(e); };
        w.querySelectorAll('[data-sw]').forEach(function (b) {
          b.addEventListener('click', async function () {
            closeModal(w);
            await cloudEnter(b.dataset.sw);
            showToast('업체를 전환했습니다.', 'success');
          });
        });
        w.querySelector('#swNewBtn').addEventListener('click', async function () {
          const btn = this;
          const name = w.querySelector('#swNewName').value.trim();
          if (!name) { fail('새 관리업체명을 입력해 주세요.'); return; }
          btn.disabled = true;
          const r = await sb.rpc('create_company_and_join', { p_name: name });
          if (r.error) { btn.disabled = false; fail(r.error); return; }
          try { await cloudLoadMemberships(cloud.user.id); } catch (e) { /* noop */ }
          closeModal(w);
          await cloudEnter(r.data.id, { message: '새 업체 "' + name + '"를 만들었습니다.' });
        });
        w.querySelector('#swJoinBtn').addEventListener('click', async function () {
          const btn = this;
          const code = w.querySelector('#swCode').value.trim().toUpperCase().replace(/\s+/g, '');
          if (!code) { fail('초대 코드를 입력해 주세요.'); return; }
          btn.disabled = true;
          const r = await sb.rpc('join_company_by_invite_code', { p_code: code });
          if (r.error) { btn.disabled = false; fail(r.error); return; }
          try { await cloudLoadMemberships(cloud.user.id); } catch (e) { /* noop */ }
          closeModal(w);
          await cloudEnter(r.data.id, { message: '"' + r.data.name + '" 업체에 합류했습니다.' });
        });
        w.querySelector('#swLogout').addEventListener('click', function () { closeModal(w); cloudLogout(); });
      }
    });
  }

  async function cloudLogout() {
    if (appMode !== 'cloud') return;
    if (cloud.remoteAsAdmin) { await exitRemoteSupport(); return; }
    const ok = await confirmModal({
      title: '로그아웃',
      message: '이 브라우저에서 로그아웃할까요?<br>클라우드에 저장된 데이터는 그대로 남아 있어 다시 로그인하면 그대로 불러옵니다.',
      okText: '로그아웃'
    });
    if (!ok) return;
    cloudUnsubscribe();
    cloud.ready = false;
    cloud.companyId = null; cloud.company = null; cloud.lastSynced = null; cloud.status = 'idle';
    clearTimeout(cloud.syncTimer); clearTimeout(cloud.retryTimer);
    cloud.syncTimer = null;
    try { localStorage.removeItem(CLOUD_COMPANY_KEY); } catch (e) { /* noop */ }
    if (sb) { try { await sb.auth.signOut(); } catch (e) { console.warn(e); } }
    state = null;
    const admin = document.getElementById('adminRoot');
    if (admin) admin.hidden = true;
    landing.tab = 'login'; landing.notice = ''; landing.busy = false;
    showLanding();
    showToast('로그아웃했습니다. 다시 로그인하면 클라우드 데이터를 그대로 불러옵니다.');
  }

  function switchTab(tab) {
    ui.tab = tab;
    render();
    if (tab === 'dashboard' && isCloud()) refreshActiveNotices();
    try { window.scrollTo(0, 0); } catch (e) { /* noop */ }
  }

  const PAGE_TITLE = {
    dashboard: '대시보드',
    tenants: '세입자 · 호실 관리',
    billing: '관리비 정산 · 수납',
    excel: '엑셀 가져오기 · 백업',
    support: '고객센터 · 원격지원',
    settings: '업체 설정'
  };

  function render() {
    if (!state) return;
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === ui.tab);
    });
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = PAGE_TITLE[ui.tab] || '';
    const chip = document.getElementById('companyChip');
    if (chip) chip.textContent = state.settings.companyName || '업체명 미설정';
    if (appMode === 'cloud') renderUiLight();

    const view = document.getElementById('view');
    if (appMode === 'cloud' && companyBlocked() && ui.tab !== 'support') {
      view.innerHTML = renderBlockedScreen();
      return;
    }
    if (ui.tab === 'dashboard') {
      view.innerHTML = renderDashboard();
    } else if (ui.tab === 'tenants') {
      view.innerHTML = renderTenants();
      syncTenantSelectionUi();
    } else if (ui.tab === 'billing') {
      view.innerHTML = renderBilling();
      syncBillSelectionUi();
    } else if (ui.tab === 'excel') {
      renderExcelTab();
    } else if (ui.tab === 'support') {
      view.innerHTML = renderSupport();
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

    let html = renderNoticeBanners();
    html += '' +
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
        (isCloud()
          ? '<p>이 업체 공간은 비어 있습니다. 기존 세입자 엑셀 리스트를 올리거나 세입자를 직접 추가해 시작하세요.<br>입력한 내용은 업체 클라우드 DB에 자동 저장·동기화됩니다.</p>' +
            '<div class="btn-row">' +
              '<button class="btn primary" data-action="goto-tab" data-tab="excel">📥 엑셀로 세입자 가져오기</button>' +
              '<button class="btn" data-action="open-add-tenant">＋ 세입자 직접 추가</button>' +
            '</div>'
          : '<p>가상의 샘플 데이터로 바로 체험하거나, 기존 세입자 엑셀 리스트를 올려 시작하세요.</p>' +
            '<div class="btn-row">' +
              '<button class="btn primary" data-action="load-sample">✨ 샘플 데이터 불러오기</button>' +
              '<button class="btn" data-action="goto-tab" data-tab="excel">📥 엑셀로 세입자 가져오기</button>' +
              '<button class="btn" data-action="open-add-tenant">＋ 세입자 직접 추가</button>' +
            '</div>') +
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
              '<div class="bld-stat-top"><div><b>' + esc(r.b.name) + '</b>' + (buildingAddrText(r.b) ? '<span class="bld-addr">' + esc(buildingAddrText(r.b)) + '</span>' : '') + '<span class="muted small"> · ' + r.cnt + '세대</span></div>' +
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
        const at = buildingAddrText(b);
        return '<button class="btab ' + (ui.tenantBuilding === b.id ? 'active' : '') + '" data-action="filter-building" data-building="' + b.id + '" title="' + esc(b.name + (at ? ' · ' + at : '')) + '">' + esc(b.name) + (at ? ' <em class="btab-addr">' + esc(at) + '</em>' : '') + ' <span>' + cnt + '</span></button>';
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

  function tenantFilteredList() {
    let list = state.tenants.filter(function (t) { return ui.tenantBuilding === 'all' || t.buildingId === ui.tenantBuilding; });
    if (!ui.tenantShowMoved) list = list.filter(function (t) { return t.status !== '퇴실'; });
    const q = String(ui.tenantSearch || '').trim().toLowerCase();
    if (q) {
      list = list.filter(function (t) {
        return [t.room, t.name, t.phone, buildingName(t.buildingId), buildingAddress(t.buildingId)].some(function (v) {
          return String(v || '').toLowerCase().indexOf(q) >= 0;
        });
      });
    }
    return sortedTenants(list);
  }

  function pruneTenantSelection(list) {
    const keep = {};
    (list || []).forEach(function (t) { if (ui.tenantSelected[t.id]) keep[t.id] = true; });
    ui.tenantSelected = keep;
  }

  function syncTenantSelectionUi() {
    if (!state || ui.tab !== 'tenants') return;
    const list = tenantFilteredList();
    const sel = list.filter(function (t) { return ui.tenantSelected[t.id]; }).length;
    const total = list.length;
    document.querySelectorAll('#view [data-tenant-select-all]').forEach(function (cb) {
      cb.checked = total > 0 && sel === total;
      cb.indeterminate = sel > 0 && sel < total;
      cb.disabled = total === 0;
    });
    document.querySelectorAll('#view [data-tenant-check]').forEach(function (cb) {
      cb.checked = !!ui.tenantSelected[cb.dataset.id];
    });
    const cnt = document.getElementById('tenantSelCount');
    if (cnt) cnt.textContent = String(sel);
    const tot = document.getElementById('tenantSelTotal');
    if (tot) tot.textContent = String(total);
    const delBtn = document.getElementById('tenantBulkDeleteBtn');
    if (delBtn) {
      delBtn.disabled = sel === 0;
      delBtn.textContent = sel ? '선택 삭제 (' + sel + ')' : '선택 삭제';
    }
    document.querySelectorAll('#view [data-tenant-row], #view [data-tenant-card]').forEach(function (el) {
      const id = el.dataset.tenantRow || el.dataset.tenantCard;
      el.classList.toggle('row-selected', !!ui.tenantSelected[id]);
    });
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

    const q = String(ui.tenantSearch || '').trim();
    const list = tenantFilteredList();
    pruneTenantSelection(list);

    if (list.length === 0) {
      return '<div class="empty-big"><div class="empty-ico">🔍</div><h3>조건에 맞는 세대가 없습니다</h3><p>검색어나 건물 필터를 바꿔 보세요. 퇴실 세대는 ‘퇴실 세대 포함’을 켜야 보입니다.</p></div>';
    }

    const selCount = list.filter(function (t) { return ui.tenantSelected[t.id]; }).length;
    const allChecked = selCount > 0 && selCount === list.length;

    const bulkBar = '<div class="bulk-bar" id="tenantBulkBar">' +
      '<label class="check bulk-check"><input type="checkbox" data-tenant-select-all' + (allChecked ? ' checked' : '') + '> 전체 선택</label>' +
      '<span class="bulk-count">선택 <b id="tenantSelCount">' + selCount + '</b> / <span id="tenantSelTotal">' + list.length + '</span>세대</span>' +
      '<span class="bulk-spacer"></span>' +
      '<button class="btn sm danger" type="button" id="tenantBulkDeleteBtn" data-action="delete-selected-tenants"' + (selCount ? '' : ' disabled') + '>' + (selCount ? '선택 삭제 (' + selCount + ')' : '선택 삭제') + '</button>' +
    '</div>';

    const rows = list.map(function (t) {
      const moved = t.status === '퇴실';
      const sel = !!ui.tenantSelected[t.id];
      const checkLabel = buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' 선택';
      return '<tr class="' + (moved ? 'muted-row' : '') + (sel ? ' row-selected' : '') + '" data-tenant-row="' + t.id + '">' +
        '<td class="check-col"><input type="checkbox" class="tenant-check" data-tenant-check data-id="' + t.id + '"' + (sel ? ' checked' : '') + ' aria-label="' + esc(checkLabel) + '"></td>' +
        '<td class="bld-cell">' + buildingCellHtml(t.buildingId) + '</td>' +
        '<td class="room-no">' + esc(t.room) + '호</td>' +
        '<td><b>' + esc(t.name) + '</b>' + (moved ? ' <span class="badge gray">퇴실</span>' : '') + '</td>' +
        '<td class="phone-cell">' + esc(t.phone || '-') + '</td>' +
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

    const cards = list.map(function (t) {
      const moved = t.status === '퇴실';
      const sel = !!ui.tenantSelected[t.id];
      const checkLabel = buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' 선택';
      return '<div class="tenant-card' + (moved ? ' muted-row' : '') + (sel ? ' row-selected' : '') + '" data-tenant-card="' + t.id + '">' +
        '<div class="tc-top">' +
          '<input type="checkbox" class="tenant-check" data-tenant-check data-id="' + t.id + '"' + (sel ? ' checked' : '') + ' aria-label="' + esc(checkLabel) + '">' +
          '<div class="tc-title"><b class="tc-room">' + esc(t.room) + '호</b><span class="tc-name">' + esc(t.name) + '</span></div>' +
          '<span class="tc-status">' + (moved ? '<span class="badge gray">퇴실</span>' : '<span class="badge green">입주</span>') + '</span>' +
        '</div>' +
        '<div class="tc-bld">' + esc(buildingName(t.buildingId)) + (buildingAddress(t.buildingId) ? ' <span class="tc-addr">' + esc(buildingAddress(t.buildingId)) + '</span>' : '') + '</div>' +
        '<div class="tc-grid">' +
          '<div><span>연락처</span><b>' + esc(t.phone || '-') + '</b></div>' +
          '<div><span>기본관리비</span><b>' + won(t.baseFee) + '원</b></div>' +
          '<div class="tc-span2"><span>보증금 / 월세</span><b>' + won(t.deposit) + ' / ' + won(t.rent) + '원</b></div>' +
          '<div class="tc-span2 tc-lease"><span>계약기간</span><b>' + esc(t.leaseStart || '-') + ' ~ ' + esc(t.leaseEnd || '-') + '</b> ' + ddayBadgeHtml(t.leaseEnd) + '</div>' +
        '</div>' +
        '<div class="tc-actions">' +
          '<button class="btn sm" data-action="edit-tenant" data-id="' + t.id + '">수정</button>' +
          '<button class="btn sm ghost" data-action="moveout-tenant" data-id="' + t.id + '">' + (moved ? '복귀' : '퇴실') + '</button>' +
          '<button class="btn sm danger-ghost" data-action="delete-tenant" data-id="' + t.id + '">삭제</button>' +
        '</div>' +
      '</div>';
    }).join('');

    return bulkBar +
      '<div class="table-wrap tenant-table-wrap"><table class="data-table tenant-table">' +
      '<thead><tr><th class="check-col"><input type="checkbox" class="tenant-check" data-tenant-select-all aria-label="전체 선택"' + (allChecked ? ' checked' : '') + '></th><th>건물</th><th>호수</th><th>세입자</th><th>연락처</th><th class="num">보증금 / 월세</th><th class="num">기본관리비</th><th>계약기간</th><th>상태</th><th>관리</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div class="tenant-cards">' + cards + '</div>' +
      '<div class="billing-table-head"><span class="small muted">총 ' + list.length + '세대 표시' + (q ? ' (검색어: ' + esc(ui.tenantSearch) + ')' : '') + '</span>' +
      '<span class="small muted">보증금 / 월세 단위: 원</span></div>';
  }

  function updateTenantTable() {
    const wrap = document.getElementById('tenantTableWrap');
    if (wrap) {
      wrap.innerHTML = renderTenantTableHTML();
      syncTenantSelectionUi();
    }
  }

  function askDeleteSelectedTenants() {
    const list = tenantFilteredList();
    const targets = list.filter(function (t) { return ui.tenantSelected[t.id]; });
    if (!targets.length) { showToast('삭제할 호실을 먼저 선택해 주세요.', 'error'); return; }
    const byB = {};
    targets.forEach(function (t) { (byB[t.buildingId] = byB[t.buildingId] || []).push(t); });
    const parts = Object.keys(byB).map(function (bid) {
      const arr = byB[bid];
      const names = arr.length <= 6
        ? ' (' + arr.map(function (t) { return esc(t.room) + '호 ' + esc(t.name); }).join(', ') + ')'
        : ' (' + arr.slice(0, 6).map(function (t) { return esc(t.room) + '호 ' + esc(t.name); }).join(', ') + ' 외 ' + (arr.length - 6) + '세대)';
      return '<b>' + esc(buildingName(bid)) + '</b> ' + arr.length + '세대' + names;
    });
    confirmModal({
      title: '선택한 세입자 · 호실 삭제',
      message: '선택한 <b>' + targets.length + '세대</b>를 삭제할까요?<br>' +
        '<span class="bulk-confirm-list">' + parts.join('<br>') + '</span>' +
        '이 세대들의 모든 월 청구 기록도 함께 삭제되며 되돌릴 수 없습니다.<br>' +
        '<span class="muted">잠시 나간 세대라면 ‘퇴실’ 처리를 권장합니다.</span>',
      okText: targets.length + '세대 삭제',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      const idMap = {};
      targets.forEach(function (t) { idMap[t.id] = true; });
      const before = state.tenants.length;
      state.tenants = state.tenants.filter(function (x) { return !idMap[x.id]; });
      const removed = before - state.tenants.length;
      Object.keys(state.bills).forEach(function (k) {
        if (idMap[k.split('|')[1]]) delete state.bills[k];
      });
      ui.tenantSelected = {};
      save(); render();
      showToast('세입자 ' + removed + '세대를 삭제했습니다.', 'success');
    });
  }

  function openTenantModal(id) {
    const t = id ? state.tenants.find(function (x) { return x.id === id; }) : null;
    if (state.buildings.length === 0) {
      showToast('먼저 건물을 추가해 주세요.', 'error');
      openBuildingModal();
      return;
    }
    const bOpts = state.buildings.map(function (b) {
      return '<option value="' + b.id + '"' + (t && t.buildingId === b.id ? ' selected' : '') + '>' + esc(buildingLabel(b.id)) + '</option>';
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
    try { q('#tfRoom').focus(); } catch (e) { /* noop */ }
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
      delete ui.tenantSelected[id];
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
      bodyHtml: '<p class="sub" style="margin-bottom:12px">건물 이름과 주소를 바꾸거나 새 건물을 추가합니다. 같은 이름이라도 주소가 다르면 다른 건물로 구분됩니다. 세입자가 있는 건물은 삭제할 수 없습니다.</p>' +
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
        const dupB = state.buildings.some(function (x) { return x.id !== b.id && normBldKey(x.name) === normBldKey(name) && normBldKey(x.address) === normBldKey(addr); });
        if (dupB) { showToast('같은 이름·주소의 건물이 이미 있습니다. 주소를 다르게 입력해 주세요.', 'error'); return; }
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
      if (state.buildings.some(function (b) { return normBldKey(b.name) === normBldKey(name) && normBldKey(b.address) === normBldKey(addr); })) { showToast('같은 이름·주소의 건물이 이미 있습니다. 주소를 다르게 입력해 주세요.', 'error'); return; }
      state.buildings.push({ id: uid('b'), name: name, address: addr });
      nameEl.value = ''; addrEl.value = '';
      save(); renderList(); render();
      showToast('건물을 추가했습니다.', 'success');
    };
    wrap.querySelector('#newBldAdd').addEventListener('click', addBuilding);
    wrap.querySelector('#newBldName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addBuilding(); } });
  }

  /* ============================================================
     9-B. 문자 · 알림톡 발송 (시연 모드 · 발송 이력 · 실발송 연동 설정)
     - 설정/이력은 state.meta.sendConfig · state.meta.sendLogs 에 보관합니다.
       · 데모 모드: localStorage(state) 안에 저장
       · 클라우드 모드: 기존 settings_meta(key='send_config' · key='send_logs') JSON으로 동기화 (DB 스키마 변경 없음)
     - 실발송은 브라우저에서 대행사 API를 직접 부르지 않고 Supabase Edge Function(send-bills)을 거칩니다.
       (API 키는 발송 요청 본문에 담지 않습니다)
     ============================================================ */
  function normalizeSendConfig(c) {
    const d = (c && typeof c === 'object') ? c : {};
    return {
      agency: d.agency === 'aligo' ? 'aligo' : 'solapi',
      senderNo: String(d.senderNo == null ? '' : d.senderNo).trim(),
      apiKey: String(d.apiKey == null ? '' : d.apiKey),
      apiSecret: String(d.apiSecret == null ? '' : d.apiSecret),
      channel: (d.channel === 'lms' || d.channel === 'sms') ? d.channel : 'alimtalk',
      templateId: String(d.templateId == null ? '' : d.templateId).trim(),
      kakaoPfId: String(d.kakaoPfId == null ? '' : d.kakaoPfId).trim(),
      mode: d.mode === 'live' ? 'live' : 'demo',
      edgeUrl: String(d.edgeUrl == null ? '' : d.edgeUrl).trim()
    };
  }
  function sendConfigOf() { return normalizeSendConfig(state && state.meta ? state.meta.sendConfig : null); }
  function isLiveSendConfig(cfg) { return !!cfg && cfg.mode === 'live' && /^https:\/\//i.test(cfg.edgeUrl || ''); }
  function sendLogsOf() { return (state && state.meta && Array.isArray(state.meta.sendLogs)) ? state.meta.sendLogs : []; }
  function appendSendLog(entry) {
    if (!state.meta) state.meta = {};
    const logs = sendLogsOf().concat([entry]);
    state.meta.sendLogs = logs.slice(-SEND_LOG_LIMIT);
    save();
  }
  function latestSendMap(ym) {
    const map = {};
    sendLogsOf().forEach(function (l) { if (l && l.ym === ym && l.tid) map[l.tid] = l; });
    return map;
  }
  function sendStatusOf(ym, tid) {
    const logs = sendLogsOf();
    for (let i = logs.length - 1; i >= 0; i--) {
      const l = logs[i];
      if (l && l.ym === ym && l.tid === tid) return l.status === 'success' ? 'sent' : l.status === 'demo' ? 'demo' : 'fail';
    }
    return 'unsent';
  }
  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtShortDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function sendBadgeHtml(tid, log) {
    const st = log ? (log.status === 'success' ? 'sent' : log.status === 'demo' ? 'demo' : 'fail') : 'unsent';
    let title = '아직 발송하지 않았습니다.';
    if (log) {
      title = fmtDateTime(log.at) + ' · ' + (SEND_CHANNEL_LABEL[log.channel] || log.channel || '-') + ' · '
        + (log.mode === 'demo' ? '시연 모드' : (SEND_LOG_STATUS_LABEL[log.status] || log.status))
        + (log.error ? ' · ' + log.error : '');
    }
    return '<span class="badge send-badge ' + SEND_STATUS_CLASS[st] + '" data-send-badge data-tid="' + esc(tid) + '" data-status="' + st + '" title="' + esc(title) + '">' + SEND_STATUS_LABEL[st] + '</span>';
  }
  function phoneDigits(v) { return String(v == null ? '' : v).replace(/[^\d]/g, ''); }
  function smsByteLen(s) {
    let n = 0;
    const str = String(s == null ? '' : s);
    for (let i = 0; i < str.length; i++) n += (str.charCodeAt(i) > 127 ? 2 : 1);
    return n;
  }
  function buildSmsHref(phone, message) {
    const digits = phoneDigits(phone);
    if (!digits) return '';
    return 'sms:' + digits + '?body=' + encodeURIComponent(String(message || ''));
  }
  function buildBillSendMessage(tenant, ym) { return buildBillMessage(buildBillPayload(tenant, ym)); }
  function sendConfigStatusInfo(cfg) {
    const c = cfg || sendConfigOf();
    const live = isLiveSendConfig(c);
    if (!live) {
      if (c.mode === 'live') {
        return { live: false, ok: false, modeLabel: '🧪 시연 모드 (실제 발송 안 됨)', text: '실발송 모드를 선택했지만 Edge Function URL(https://…)이 비어 있어 시연 모드로 동작합니다.' };
      }
      return { live: false, ok: true, modeLabel: '🧪 시연 모드 (실제 발송 안 됨)', text: '실제 문자·알림톡은 발송되지 않으며, 발송 이력에 "시연"으로 기록됩니다.' };
    }
    const missing = [];
    if (!c.senderNo) missing.push('발신번호');
    if (!c.apiKey) missing.push('API Key / User ID');
    if (!c.apiSecret) missing.push('API Secret / API Key');
    if (missing.length) {
      return { live: true, ok: false, modeLabel: '📤 실발송 모드', text: '실발송 설정에 ' + missing.join(' · ') + ' 입력이 필요합니다. (미입력 시 실발송이 실패합니다.)' };
    }
    return { live: true, ok: true, modeLabel: '📤 실발송 모드', text: '실발송 연동 준비됨 — ' + SEND_AGENCY_LABEL[c.agency] + ' · Edge Function(' + c.edgeUrl + ') 경유로 발송합니다.' };
  }
  function sendEstimateHtml(channel, live, count) {
    const unit = SEND_CHANNEL_COST[channel] || 0;
    if (!live) {
      return '🧪 <b>시연 모드</b> · 실제 과금 없음<br><span class="muted">참고 실비: ' + SEND_CHANNEL_COST_NOTE + '</span>';
    }
    return '📤 예상 실비: <b>약 ' + won(unit * count) + '원</b> (' + count + '세대 × 약 ' + unit + '원/건)<br><span class="muted">' + SEND_CHANNEL_COST_NOTE + '</span>';
  }
  function syncBillSelectionUi() {
    if (!state || ui.tab !== 'billing') return;
    const rows = billingRows(ui.billYm, ui.billBuilding);
    const visible = {};
    rows.forEach(function (r) { visible[r.tenant.id] = true; });
    Object.keys(ui.billSelected).forEach(function (id) { if (!visible[id]) delete ui.billSelected[id]; });
    const sel = rows.filter(function (r) { return ui.billSelected[r.tenant.id]; });
    const total = rows.length;
    document.querySelectorAll('#view [data-bill-select-all]').forEach(function (cb) {
      cb.checked = total > 0 && sel.length === total;
      cb.indeterminate = sel.length > 0 && sel.length < total;
      cb.disabled = total === 0;
    });
    document.querySelectorAll('#view [data-bill-check]').forEach(function (cb) {
      cb.checked = !!ui.billSelected[cb.dataset.id];
    });
    document.querySelectorAll('#view [data-bill-row], #view [data-bill-card]').forEach(function (el) {
      const id = el.dataset.billRow || el.dataset.billCard;
      el.classList.toggle('row-selected', !!ui.billSelected[id]);
    });
    const cnt = document.getElementById('billSelCount');
    if (cnt) cnt.textContent = String(sel.length);
    const btn = document.getElementById('billBulkSendBtn');
    if (btn) {
      btn.disabled = sel.length === 0;
      const c = document.getElementById('billSendBtnCount');
      if (c) c.textContent = String(sel.length);
    }
    const clr = document.getElementById('billSelClearBtn');
    if (clr) clr.hidden = sel.length === 0;
    const hint = document.getElementById('billSelHint');
    if (hint) {
      const noPhone = sel.filter(function (r) { return !phoneDigits(r.tenant.phone); }).length;
      hint.textContent = (sel.length && noPhone) ? ('연락처 없음 ' + noPhone + '세대 자동 제외') : '';
    }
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
        return '<option value="' + b.id + '"' + (bid === b.id ? ' selected' : '') + '>' + esc(buildingLabel(b.id)) + '</option>';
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
          '<span class="pill blue">' + esc(buildingLabel(bid)) + ' · ' + targets.length + '세대</span>' +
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

      const sendMap = latestSendMap(ym);
      const sendCfg = sendConfigOf();
      const sendInfo = sendConfigStatusInfo(sendCfg);
      const sendStat = { sent: 0, demo: 0, fail: 0, unsent: 0 };
      rows.forEach(function (r) {
        const lg = sendMap[r.tenant.id];
        const sst = lg ? (lg.status === 'success' ? 'sent' : lg.status === 'demo' ? 'demo' : 'fail') : 'unsent';
        sendStat[sst] += 1;
      });
      const selCount = rows.filter(function (r) { return ui.billSelected[r.tenant.id]; }).length;

      const body = rows.map(function (r) {
        const t = r.tenant, b = r.bill;
        const tot = billTotal(b);
        const moved = t.status === '퇴실';
        const st = (b.status === 'paid' || b.status === 'partial') ? b.status : 'unpaid';
        const sel = !!ui.billSelected[t.id];
        const slog = sendMap[t.id] || null;
        const hasPhone = !!phoneDigits(t.phone);
        const checkLabel = buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' 발송 선택';
        return '<tr data-tid="' + t.id + '" data-bill-row="' + t.id + '" class="' + (moved ? 'muted-row' : '') + (sel ? ' row-selected' : '') + '">' +
          '<td class="check-col"><input type="checkbox" class="tenant-check" data-bill-check data-id="' + t.id + '"' + (sel ? ' checked' : '') + ' aria-label="' + esc(checkLabel) + '"></td>' +
          (showBld ? '<td class="bld-cell">' + buildingCellHtml(t.buildingId) + '</td>' : '') +
          '<td class="room-no">' + esc(t.room) + '호</td>' +
          '<td><b>' + esc(t.name) + '</b>' + (moved ? ' <span class="badge gray">퇴실</span>' : '') + (hasPhone ? '' : ' <span class="badge amber" title="연락처가 없어 발송 대상에서 자동 제외됩니다">연락처 없음</span>') + '<div data-usage-mini>' + usageMiniHtml(b) + '</div></td>' +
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
          '<td class="send-cell" data-send-cell data-tid="' + t.id + '">' + sendBadgeHtml(t.id, slog) + (slog ? '<span class="send-when">' + esc(fmtShortDateTime(slog.at)) + '</span>' : '') + '</td>' +
          '<td class="action-cell actions-cell">' +
            '<button type="button" class="btn sm primary" data-action="preview-bill" data-tid="' + t.id + '" data-ym="' + ym + '">고지서</button>' +
            '<button type="button" class="btn sm" data-action="send-one" data-tid="' + t.id + '" title="이 세대에 바로 발송">📤 발송</button>' +
            '<button type="button" class="btn sm ghost" data-action="copy-link" data-tid="' + t.id + '" data-ym="' + ym + '">링크 복사</button>' +
          '</td>' +
        '</tr>';
      }).join('');

      const cards = rows.map(function (r) {
        const t = r.tenant, b = r.bill;
        const tot = billTotal(b);
        const moved = t.status === '퇴실';
        const st = (b.status === 'paid' || b.status === 'partial') ? b.status : 'unpaid';
        const sel = !!ui.billSelected[t.id];
        const slog = sendMap[t.id] || null;
        const hasPhone = !!phoneDigits(t.phone);
        const checkLabel = buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' 발송 선택';
        const useParts = [];
        const wu = usageVal(b.waterUsage), eu = usageVal(b.elecUsage);
        if (wu != null) useParts.push('수도 ' + fmtUsage(wu) + '㎥');
        if (eu != null) useParts.push('전기 ' + fmtUsage(eu) + 'kWh');
        return '<div class="bill-mcard' + (moved ? ' muted-row' : '') + (sel ? ' row-selected' : '') + '" data-bill-card="' + t.id + '">' +
          '<div class="bmc-top">' +
            '<input type="checkbox" class="tenant-check" data-bill-check data-id="' + t.id + '"' + (sel ? ' checked' : '') + ' aria-label="' + esc(checkLabel) + '">' +
            '<div class="bmc-title"><b class="bmc-room">' + esc(t.room) + '호</b><span class="bmc-name">' + esc(t.name) + '</span>' + (moved ? '<span class="badge gray">퇴실</span>' : '') + '</div>' +
            sendBadgeHtml(t.id, slog) +
          '</div>' +
          '<div class="bmc-bld">' + esc(buildingName(t.buildingId)) + (hasPhone ? ' · ' + esc(t.phone) : ' · <span class="red">연락처 없음</span>') + (slog ? ' · ' + esc(fmtShortDateTime(slog.at)) : '') + '</div>' +
          '<div class="bmc-grid">' +
            '<div><span>청구 합계</span><b>' + won(tot) + '원</b></div>' +
            '<div><span>납부 상태</span><b>' + STATUS_LABEL[st] + '</b></div>' +
            (useParts.length ? '<div class="bmc-span2"><span>이번 달 사용량</span><b>' + useParts.join(' · ') + '</b></div>' : '') +
          '</div>' +
          '<div class="bmc-actions">' +
            '<button type="button" class="btn sm primary" data-action="preview-bill" data-tid="' + t.id + '" data-ym="' + ym + '">고지서</button>' +
            '<button type="button" class="btn sm" data-action="send-one" data-tid="' + t.id + '">📤 발송</button>' +
            '<button type="button" class="btn sm" data-action="copy-link" data-tid="' + t.id + '" data-ym="' + ym + '">링크 복사</button>' +
            '<button type="button" class="btn sm ghost" data-action="cycle-status" data-tid="' + t.id + '">' + STATUS_LABEL[st] + ' →</button>' +
          '</div>' +
        '</div>';
      }).join('');

      const bar = '<div class="bulk-bar bill-send-bar" id="billSendBar">' +
        '<label class="check bulk-check"><input type="checkbox" data-bill-select-all aria-label="전체 선택"> 전체 선택</label>' +
        '<button class="btn sm" type="button" data-action="bill-select-unsent">미발송만 선택</button>' +
        '<button class="btn sm ghost" type="button" id="billSelClearBtn" data-action="bill-clear-selection" hidden>선택 해제</button>' +
        '<span class="bulk-count">선택 <b id="billSelCount">' + selCount + '</b> / ' + rows.length + '세대</span>' +
        '<span class="small muted" id="billSelHint"></span>' +
        '<span class="send-summary">발송완료 ' + sendStat.sent + ' · 시연 ' + sendStat.demo + ' · 실패 ' + sendStat.fail + ' · 미발송 ' + sendStat.unsent + '</span>' +
        '<span class="send-mode-pill ' + (sendInfo.live ? 'live' : 'demo') + '" id="billSendModeBadge" title="' + esc(sendInfo.text) + '">' + sendInfo.modeLabel + '</span>' +
        '<span class="bulk-spacer"></span>' +
        '<button class="btn sm primary" type="button" id="billBulkSendBtn" data-action="open-send-modal"' + (selCount ? '' : ' disabled') + '>📤 선택 고지서 발송 (<span id="billSendBtnCount">' + selCount + '</span>)</button>' +
      '</div>';

      tableHtml = '<div class="card table-card">' +
        '<div class="billing-table-head">' +
          '<div><h3>세대별 부과 내역 <span class="muted small" style="font-weight:600">· ' + ymLabel(ym) + ' · ' + rows.length + '세대</span></h3></div>' +
          '<span class="small muted">금액은 칸을 눌러 직접 수정 · 납부 상태 버튼을 누르면 미납 → 완납 → 부분납 순으로 바뀝니다</span>' +
        '</div>' +
        bar +
        '<div class="table-wrap bill-table-wrap"><table class="data-table bill-table">' +
          '<thead><tr><th class="check-col"><input type="checkbox" class="tenant-check" data-bill-select-all aria-label="전체 선택"></th>' + (showBld ? '<th>건물</th>' : '') + '<th>호수</th><th>세입자</th>' +
            ITEMS.map(function (it) { return '<th class="num">' + it.label + '</th>'; }).join('') +
            '<th class="num">합계</th><th>납부 상태</th><th>발송</th><th>고지서</th></tr></thead>' +
          '<tbody>' + body + '</tbody>' +
          '<tfoot id="billFoot"><tr class="total-row"><td colspan="' + (showBld ? 4 : 3) + '">합계</td>' +
            ITEMS.map(function (it) { return '<td class="num" id="ft-' + it.key + '">' + won(sumItems[it.key]) + '</td>'; }).join('') +
            '<td class="num" id="ft-total"><b>' + won(grand) + '</b></td><td colspan="3"></td></tr></tfoot>' +
        '</table></div>' +
        '<div class="bill-cards">' + cards + '</div>' +
      '</div>';
    }

    let usageCardHtml = '';
    if (rows.length > 0) {
      usageCardHtml = '<div class="card usage-card">' +
        '<div class="card-head">' +
          '<div><h3>💧 수도량 · ⚡ 전기사용량 입력</h3>' +
          '<p class="sub">세대별 계량기 사용량을 적으면 <b>스마트·인쇄 고지서</b>에 함께 표시됩니다. 비워 두면 숨기며, 소수점 입력도 됩니다(선택).</p></div>' +
          '<span class="pill blue">' + esc(ymLabel(ym)) + ' · ' + rows.length + '세대</span>' +
        '</div>' +
        '<div class="usage-grid">' +
          rows.map(function (r) {
            const t = r.tenant, b = r.bill;
            const moved = t.status === '퇴실';
            const wu = usageVal(b.waterUsage), eu = usageVal(b.elecUsage);
            return '<div class="usage-tile' + (moved ? ' muted-row' : '') + '">' +
              '<div class="usage-who"><b>' + esc(t.room) + '호</b><span>' + esc(t.name) + '</span>' + (showBld ? '<small>' + esc(buildingName(t.buildingId)) + '</small>' : '') + '</div>' +
              '<div class="usage-fields">' +
                '<label class="usage-field"><span>수도량</span><div class="usage-input-wrap"><input type="number" inputmode="decimal" class="usage-input" data-usage-field="water" data-tid="' + t.id + '" min="0" step="0.01" placeholder="0" value="' + (wu != null ? wu : '') + '" aria-label="' + esc(t.name) + ' 수도 사용량"><em>㎥</em></div></label>' +
                '<label class="usage-field"><span>전기</span><div class="usage-input-wrap"><input type="number" inputmode="decimal" class="usage-input" data-usage-field="electric" data-tid="' + t.id + '" min="0" step="0.01" placeholder="0" value="' + (eu != null ? eu : '') + '" aria-label="' + esc(t.name) + ' 전기 사용량"><em>kWh</em></div></label>' +
              '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</div>';
    }

    return '' +
      '<div class="page-head">' +
        '<div><h2>관리비 정산 · 수납</h2><p class="sub">공용비 1/N 배분, 호실별 항목 수정, 납부 상태 관리, 스마트 고지서 발송까지 한 화면에서 처리합니다.</p></div>' +
        '<div class="head-actions">' +
          '<button class="btn" type="button" data-action="open-ocr">📷 영수증·고지서 OCR 인식</button>' +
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
      usageCardHtml +
      tableHtml +
      renderSendHistoryHtml();
  }

  function renderSendHistoryHtml() {
    const logs = sendLogsOf().slice().reverse();
    const head = '<div class="send-history-head">' +
      '<div><h3>📨 발송 이력</h3><p class="sub" style="margin-top:2px">문자·알림톡 발송 기록입니다. 최근 ' + SEND_LOG_LIMIT + '건까지 보관하며, 마지막 발송 상태가 세대별 발송 배지에 표시됩니다.</p></div>' +
      '<span class="pill blue">최근 ' + logs.length + '건</span>' +
    '</div>';
    if (!logs.length) {
      return '<div class="card send-history-card" id="sendHistoryCard">' + head +
        '<div class="send-history-empty">아직 발송 이력이 없습니다. 세대를 체크하고 <b>📤 선택 고지서 발송</b>을 눌러 보세요.</div></div>';
    }
    const items = logs.map(function (l) {
      const stLabel = SEND_LOG_STATUS_LABEL[l.status] || l.status;
      const stCls = SEND_LOG_STATUS_CLASS[l.status] || 'gray';
      return '<div class="send-log-item" data-log-id="' + esc(l.id || '') + '" data-log-status="' + esc(l.status || '') + '">' +
        '<div class="sl-main">' +
          '<b class="sl-who">' + esc(l.building || '') + ' ' + esc(l.room || '') + '호 · ' + esc(l.name || '') + '</b>' +
          '<span class="badge ' + stCls + '">' + esc(stLabel) + '</span>' +
          '<span class="sl-time">' + esc(fmtDateTime(l.at)) + '</span>' +
        '</div>' +
        '<div class="sl-sub">' +
          '<span>청구월 ' + esc(ymLabel(l.ym)) + '</span>' +
          '<span>수신번호 ' + esc(l.phone || '-') + '</span>' +
          '<span>채널 ' + esc(SEND_CHANNEL_SHORT[l.channel] || l.channel || '-') + '</span>' +
          '<span>모드 ' + (l.mode === 'demo' ? '시연 모드' : '실발송') + '</span>' +
        '</div>' +
        (l.error ? '<div class="sl-err">오류 사유: ' + esc(l.error) + '</div>' : '') +
      '</div>';
    }).join('');
    return '<div class="card send-history-card" id="sendHistoryCard">' + head +
      '<div class="send-log-list">' + items + '</div></div>';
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
    const mini = tr.querySelector('[data-usage-mini]');
    if (mini) mini.innerHTML = usageMiniHtml(bill);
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
    const smsHref = buildSmsHref(tenant.phone, msg);
    const wrap = openModal({
      title: buildingName(tenant.buildingId) + ' ' + tenant.room + '호 · ' + ymLabel(ym) + ' 스마트 고지서',
      size: 'preview-modal',
      bodyHtml: '<div class="preview-layout">' +
        '<div class="preview-phone"><div class="phone-frame"><div class="bill-card" id="previewBillCard">' + billCardInner(payload) + '</div></div></div>' +
        '<aside class="preview-side">' +
          '<h4>스마트 고지서 발송</h4>' +
          '<p class="sub">종이 고지서 대신 세입자 폰에서 바로 열리는 모바일 고지서입니다. 링크 안에 고지서 내용이 압축되어 들어 있어 서버 없이 열립니다.</p>' +
          '<button type="button" class="btn primary block" data-pv="send">📤 이 세대에 바로 발송 (문자·알림톡)</button>' +
          (smsHref
            ? '<a class="btn block" data-pv="sms" href="' + esc(smsHref) + '">📱 내 폰 문자로 바로 보내기</a>'
            : '<button type="button" class="btn block" disabled>📱 내 폰 문자로 바로 보내기 (연락처 없음)</button>') +
          '<div class="pv-divider"><span>또는 직접 복사·저장</span></div>' +
          '<button type="button" class="btn block" data-pv="copy">① 카톡·문자용 링크 + 안내 문구 복사</button>' +
          '<button type="button" class="btn block" data-pv="png">② 고지서 이미지(PNG) 저장</button>' +
          '<button type="button" class="btn block" data-pv="print">③ 어르신 은행 납부용 인쇄 / PDF 저장</button>' +
          '<a class="btn block ghost" href="' + esc(link) + '" target="_blank" rel="noopener">④ 새 탭에서 스마트 고지서 열기 ↗</a>' +
          '<div class="link-box"><label>스마트 고지서 링크</label><textarea id="pvLinkBox" readonly rows="3">' + esc(link) + '</textarea></div>' +
          '<div class="pv-info">' +
            '<b>' + esc(payload.n) + '</b> 님 · ' + esc(payload.b) + ' ' + esc(payload.r) + '호<br>' +
            '청구금액 <b>' + won(payload.tot) + '원</b> · 납부기한 <b>' + esc(prettyDue(payload.due)) + '</b><br>' +
            ((payload.wu != null || payload.eu != null)
              ? '사용량: ' + (payload.wu != null ? '수도 <b>' + fmtUsage(payload.wu) + '㎥</b>' : '') + (payload.wu != null && payload.eu != null ? ' · ' : '') + (payload.eu != null ? '전기 <b>' + fmtUsage(payload.eu) + 'kWh</b>' : '') + '<br>'
              : '') +
            '연락처: ' + esc(tenant.phone || '미등록') + '<br>' +
            '<span class="muted">※ 링크는 복사한 시점의 금액으로 고정됩니다. 금액을 수정했다면 링크를 다시 복사해 보내세요.</span>' +
          '</div>' +
        '</aside>' +
      '</div>',
      onMount: function (w) {
        w.querySelector('[data-pv="send"]').addEventListener('click', function () {
          closeModal(w);
          openSendModal([tid], ym);
        });
        w.querySelector('[data-pv="copy"]').addEventListener('click', function () {
          copyText(msg, '카톡·문자용 링크와 안내 문구가 복사되었습니다.');
        });
        w.querySelector('[data-pv="png"]').addEventListener('click', function () { saveBillPng(payload); });
        w.querySelector('[data-pv="print"]').addEventListener('click', function () { printBillHTML(payload, link); });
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
     10-B. 발송 확인 모달 · 순차 발송(시연/실발송) · 발송 이력
     ============================================================ */
  function sendDelay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  function openSendModal(tids, ymArg) {
    const ym = ymArg || ui.billYm || currentYm();
    const want = {};
    (Array.isArray(tids) ? tids : [tids]).forEach(function (id) { if (id) want[id] = true; });
    const tenants = state.tenants.filter(function (t) { return want[t.id] && getBill(ym, t.id); });
    tenants.sort(function (a, b) {
      const ka = tenantSortKey(a), kb = tenantSortKey(b);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    if (!tenants.length) { showToast('발송할 세대를 먼저 선택해 주세요.', 'error'); return null; }

    const targets = tenants.map(function (t) {
      return { tenant: t, message: buildBillSendMessage(t, ym), hasPhone: !!phoneDigits(t.phone) };
    });
    const sendable = targets.filter(function (x) { return x.hasPhone; });
    const excludedCount = targets.length - sendable.length;
    const cfg = sendConfigOf();
    const live = isLiveSendConfig(cfg);
    const defaultChannel = cfg.channel || 'alimtalk';
    const first = sendable[0] || targets[0];
    const pvBytes = smsByteLen(first.message);

    const channelOpts = ['alimtalk', 'lms', 'sms'].map(function (k) {
      return '<option value="' + k + '"' + (defaultChannel === k ? ' selected' : '') + '>' + esc(SEND_CHANNEL_LABEL[k]) + ' (' + SEND_CHANNEL_SHORT[k] + ')</option>';
    }).join('');

    const targetList = targets.map(function (x) {
      const t = x.tenant;
      return '<div class="send-target-item' + (x.hasPhone ? '' : ' excluded') + '">' +
        '<div><b>' + esc(t.room) + '호</b> ' + esc(t.name) + ' <span class="muted">· ' + esc(buildingName(t.buildingId)) + '</span></div>' +
        '<div class="send-target-phone">' + (x.hasPhone ? esc(t.phone) : '<span class="badge red">연락처 없음 · 제외</span>') + '</div>' +
      '</div>';
    }).join('');

    const bodyHtml = '' +
      '<div class="send-mode-banner ' + (live ? 'live' : 'demo') + '" id="sendModeBanner">' +
        (live
          ? '📤 <b>실발송 모드</b> — Supabase Edge Function(<code>send-bills</code>)을 거쳐 실제 문자·알림톡이 발송되며 발송 대행사 요금이 부과됩니다.'
          : '🧪 <b>시연 모드 (실제 발송 안 됨)</b> — 실제 문자·알림톡은 발송되지 않으며, 발송 이력에 <b>시연</b>으로 기록됩니다. 업체 설정의 발송 연동에서 실발송으로 전환할 수 있습니다.') +
      '</div>' +
      '<div class="send-sec-title">발송 대상 <span class="muted">(' + targets.length + '세대' + (excludedCount ? ' · 연락처 없음 ' + excludedCount + '세대 자동 제외' : '') + ')</span></div>' +
      '<div class="send-target-list" id="sendTargetList">' + targetList + '</div>' +
      (excludedCount ? '<p class="send-exclude-note">⚠️ 연락처가 없는 ' + excludedCount + '세대는 자동으로 제외됩니다. (세입자 · 호실 관리에서 연락처를 입력하세요)</p>' : '') +
      '<div class="send-sec-title">발송 채널</div>' +
      '<select class="input" id="sendChannel" aria-label="발송 채널">' + channelOpts + '</select>' +
      '<div class="send-estimate" id="sendEstimate">' + sendEstimateHtml(defaultChannel, live, sendable.length) + '</div>' +
      '<div class="send-sec-title">메시지 미리보기</div>' +
      '<div class="send-preview-box"><pre id="sendPreviewPre">' + esc(first.message) + '</pre></div>' +
      '<div class="send-preview-meta" id="sendPreviewMeta">미리보기: ' + esc(buildingName(first.tenant.buildingId)) + ' ' + esc(first.tenant.room) + '호 ' + esc(first.tenant.name) + '님 기준 · 세대별 이름·호수·금액이 자동으로 바뀌어 발송됩니다 · ' + first.message.length + '자 / ' + pvBytes + 'byte (SMS 90byte 초과 시 LMS 발송·과금)</div>' +
      '<div class="send-progress" id="sendProgress" hidden>' +
        '<div class="progress"><i id="sendProgressBar" style="width:0%"></i></div>' +
        '<div class="send-progress-text" id="sendProgressText">0 / ' + sendable.length + ' 발송 준비</div>' +
        '<div class="send-result-list" id="sendResultList"></div>' +
        '<div class="send-complete" id="sendComplete" hidden></div>' +
      '</div>';

    const wrap = openModal({
      title: '📤 스마트 고지서 발송 (' + targets.length + '세대)',
      size: 'send-modal',
      bodyHtml: bodyHtml,
      footerHtml: '<button class="btn ghost" type="button" id="sendCloseBtn" data-close-modal>닫기</button>' +
        '<button class="btn primary" type="button" id="sendStartBtn"' + (sendable.length ? '' : ' disabled') + '>' +
          (sendable.length ? '📤 발송 시작 (' + sendable.length + '세대)' : '발송 가능한 세대 없음 (연락처 없음)') +
        '</button>',
      onMount: function (w) {
        const chSel = w.querySelector('#sendChannel');
        chSel.addEventListener('change', function () {
          const est = w.querySelector('#sendEstimate');
          if (est) est.innerHTML = sendEstimateHtml(chSel.value, live, sendable.length);
        });
        const startBtn = w.querySelector('#sendStartBtn');
        startBtn.addEventListener('click', function () {
          if (!sendable.length) return;
          runSendFlow(w, {
            ym: ym, sendable: sendable, excludedCount: excludedCount,
            channel: chSel.value, live: live, cfg: cfg
          });
        });
      }
    });
    return wrap;
  }

  async function sendOneBill(x, channel, cfg, ym) {
    const t = x.tenant;
    try {
      if (!sb) throw new Error('실발송은 클라우드 로그인 후 사용할 수 있습니다.');
      const sessRes = await sb.auth.getSession();
      const token = sessRes && sessRes.data && sessRes.data.session && sessRes.data.session.access_token;
      if (!token) throw new Error('로그인 세션이 없어 실발송할 수 없습니다. 다시 로그인해 주세요.');
      const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token };
      if (window.VM_CONFIG && window.VM_CONFIG.SUPABASE_ANON_KEY) headers.apikey = window.VM_CONFIG.SUPABASE_ANON_KEY;
      const res = await fetch(cfg.edgeUrl, {
        method: 'POST', headers: headers,
        body: JSON.stringify({
          companyId: cloud.companyId || '', to: phoneDigits(t.phone), text: x.message, channel: channel,
          agency: cfg.agency, senderNo: phoneDigits(cfg.senderNo), templateId: cfg.templateId, kakaoPfId: cfg.kakaoPfId,
          ym: ym, room: t.room, name: t.name, building: buildingName(t.buildingId)
        })
      });
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok || (data && data.ok === false)) {
        throw new Error((data && (data.error || data.message)) || ('발송 서버 오류 (' + res.status + ')'));
      }
      return { status: 'success', error: '', mode: 'live' };
    } catch (err) {
      return { status: 'fail', error: String((err && err.message) || err), mode: 'live' };
    }
  }

  async function runSendFlow(w, opt) {
    const ym = opt.ym, list = opt.sendable, channel = opt.channel, live = opt.live, cfg = opt.cfg;
    const startBtn = w.querySelector('#sendStartBtn');
    const closeBtn = w.querySelector('#sendCloseBtn');
    const prog = w.querySelector('#sendProgress');
    const bar = w.querySelector('#sendProgressBar');
    const textEl = w.querySelector('#sendProgressText');
    const resList = w.querySelector('#sendResultList');
    const doneEl = w.querySelector('#sendComplete');
    if (startBtn) { startBtn.disabled = true; startBtn.textContent = '발송 중…'; }
    if (closeBtn) closeBtn.disabled = true;
    if (prog) prog.hidden = false;
    if (resList) {
      resList.innerHTML = list.map(function (x) {
        const t = x.tenant;
        return '<div class="send-result-item pending" data-sr-tid="' + esc(t.id) + '">' +
          '<span>' + esc(t.room) + '호 ' + esc(t.name) + ' <span class="muted">· ' + esc(t.phone) + '</span></span>' +
          '<span class="sr-status">대기</span></div>';
      }).join('');
    }

    const results = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      const t = x.tenant;
      const row = resList ? resList.querySelector('[data-sr-tid="' + t.id + '"]') : null;
      if (row) { row.className = 'send-result-item pending'; row.querySelector('.sr-status').textContent = '발송 중…'; }
      if (textEl) textEl.textContent = (i + 1) + ' / ' + list.length + ' 발송 중… (' + t.room + '호 ' + t.name + ')';
      let r;
      if (!live) {
        await sendDelay(240);
        r = { status: 'demo', error: '', mode: 'demo' };
      } else {
        r = await sendOneBill(x, channel, cfg, ym);
      }
      appendSendLog({
        id: uid('sl'), at: new Date().toISOString(), ym: ym, tid: t.id,
        building: buildingName(t.buildingId), room: t.room, name: t.name, phone: t.phone,
        channel: channel, mode: r.mode || (live ? 'live' : 'demo'), status: r.status, error: r.error || '',
        bytes: smsByteLen(x.message)
      });
      results.push({ tid: t.id, status: r.status, error: r.error || '' });
      if (row) {
        row.className = 'send-result-item ' + (r.status === 'success' ? 'success' : r.status === 'demo' ? 'demo' : 'fail');
        row.querySelector('.sr-status').textContent = (r.status === 'success' ? '성공' : r.status === 'demo' ? '시연' : ('실패' + (r.error ? ': ' + r.error : '')));
      }
      if (bar) bar.style.width = Math.round(((i + 1) / list.length) * 100) + '%';
      if (textEl) textEl.textContent = (i + 1) + ' / ' + list.length + ' 처리 완료';
      render();
    }

    const okCnt = results.filter(function (r) { return r.status === 'success' || r.status === 'demo'; }).length;
    const failCnt = results.filter(function (r) { return r.status === 'fail'; }).length;
    if (doneEl) {
      doneEl.hidden = false;
      doneEl.className = 'send-complete' + (!live ? ' demo' : '') + (failCnt ? ' has-fail' : '');
      doneEl.innerHTML = (live ? '✅ 발송 완료' : '🧪 시연 발송 완료 (실제 발송 안 됨)') +
        ' — 성공 <b>' + okCnt + '건</b> · 실패 <b>' + failCnt + '건</b> · 제외 <b>' + opt.excludedCount + '건</b>' +
        (failCnt ? '<br><span class="small">실패 사유는 아래 결과와 발송 이력에서 확인하세요.</span>' : '');
    }
    if (textEl) textEl.textContent = '완료 — ' + list.length + '세대 처리';
    if (startBtn) { startBtn.disabled = true; startBtn.textContent = '발송 완료 (' + okCnt + '건)'; }
    if (closeBtn) closeBtn.disabled = false;
    ui.billSelected = {};
    render();
    showToast((live ? '발송 완료' : '시연 발송 완료 (실제 발송 안 됨)') + ' · 성공 ' + okCnt + '건 · 실패 ' + failCnt + '건 · 제외 ' + opt.excludedCount + '건', failCnt ? 'error' : 'success');
  }

  /* ============================================================
     11. 엑셀 가져오기 · 내보내기 · 백업
     ============================================================ */
  let importState = null;
  let _sheetSeq = 0;

  /* ============================================================
     11-A. 다중 파일 · 다중 시트 공통 도우미
     ============================================================ */
  const SHEET_MONTH_RE = /^((?:19|20)\d{2})\s*[-._\/년]?\s*(\d{1,2})\s*(?:월|월분)?$/;

  function sheetMonthOnly(name) {
    const m = SHEET_MONTH_RE.exec(String(name == null ? '' : name).trim());
    if (!m) return '';
    const mo = +m[2];
    if (mo < 1 || mo > 12) return '';
    return m[1] + '-' + pad2(mo);
  }

  function isGenericSheetName(name) {
    const s = String(name == null ? '' : name).trim();
    if (!s) return true;
    const n = s.toLowerCase().replace(/\s+/g, '');
    if (/^(sheet|시트)\d*$/.test(n)) return true;
    if (/^(세입자|세입자목록|세입자리스트|세입자현황|세입자명단|관리비|관리비청구내역|관리비내역|관리비현황|청구내역|청구현황|업체설정|설정|작성안내|작성방법|사용안내|사용방법|안내|도움말|가이드|목록|데이터|내역|샘플|예시|설명|현황|명단|리스트|수납|수납현황|계약|계약현황|미납|납부|월별|전체|기본|자료|기타|기타시트|readme|guide|sample)$/.test(n)) return true;
    if (/^(작성|사용|이용)(안내|설명|방법|가이드)$/.test(n)) return true;
    return false;
  }

  // 시트 이름이 건물명 형태인지 (예: 해오름빌, 101동, 다온빌리지)
  function isBuildingLikeName(name) {
    const s = String(name == null ? '' : name).trim();
    if (!s || s.length > 30) return false;
    if (isGenericSheetName(s)) return false;
    if (sheetMonthOnly(s)) return false;
    if (/^\d+$/.test(s)) return false;
    if (/^[0-9A-Za-z가-힣]{1,6}\s*동$/.test(s)) return true;   // 101동, A동
    if (/(빌리지|빌라|빌|하우스|타운|맨션|아파트|주택|오피스텔|빌딩|파크|캐슬|하임|팰리스|리체|자이|래미안|힐스|포레|루체|센트럴|스카이|코아|휴먼|마을|홈스|스위트|가든|더샵|아이파크|위브|시티|밸리)/.test(s)) return true;
    return false;
  }

  // 시트 이름에서 월(2026-11) · 건물명(해오름빌)을 뽑아냄
  function parseSheetNameMeta(name) {
    const raw = String(name == null ? '' : name).trim();
    const out = { ym: '', building: '' };
    if (!raw) return out;
    const onlyYm = sheetMonthOnly(raw);
    if (onlyYm) { out.ym = onlyYm; return out; }
    const m = /((?:19|20)\d{2})\s*[-._\/년]\s*(\d{1,2})\s*월?(?:분)?/.exec(raw);
    if (m) {
      const mo = +m[2];
      if (mo >= 1 && mo <= 12) out.ym = m[1] + '-' + pad2(mo);
    }
    if (out.ym) {
      const rest = raw.replace(m[0], ' ').replace(/[._\-\/()\[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (rest && !isGenericSheetName(rest) && !/^\d+$/.test(rest)) out.building = rest;
      return out;
    }
    if (isBuildingLikeName(raw)) out.building = raw;
    return out;
  }

  function cellToText(v) {
    if (v == null) return '';
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : fmtDate(v);
    return String(v).trim();
  }

  // 헤더 행 후보 조건: 2칸 이상, 셀 문자열이 짧고 안내문(번호·콜론) 형태가 아닐 것
  function headerCandidateOk(row) {
    if (!row) return false;
    let nonEmpty = 0;
    for (let i = 0; i < row.length; i++) {
      const s = cellToText(row[i]);
      if (!s) continue;
      nonEmpty++;
      if (s.length > 30) return false;
      if (/^\s*\d+\s*[.)]\s*/.test(s)) return false;
      if (/[:：]/.test(s) && s.length > 12) return false;
    }
    return nonEmpty >= 2;
  }

  function buildHeadersFromRow(row, maxCols) {
    const headers = [];
    for (let i = 0; i < maxCols; i++) {
      const txt = row ? cellToText(row[i]) : '';
      headers.push(txt || ('(열 ' + colLetter(i) + ')'));
    }
    return headers;
  }

  // 첫 15행 안에서 헤더 행을 자동 탐지 (제목 행이 위에 있어도 찾아냄)
  function detectHeaderRow(aoa, maxCols, kind) {
    const mapper = kind === 'bill' ? autoMapBillHeaders : autoMapHeaders;
    const limit = Math.min(aoa.length, 15);
    let best = null;
    for (let r = 0; r < limit; r++) {
      const row = aoa[r];
      if (!headerCandidateOk(row)) continue;
      const headers = buildHeadersFromRow(row, maxCols);
      const mapping = mapper(headers);
      const hit = {};
      let score = 0;
      mapping.forEach(function (f) {
        if (!f || hit[f]) return;
        hit[f] = true;
        score += (f === 'ym' || f === 'room' || f === 'building' || f === 'name') ? 2 : 1;
      });
      if (hit.room) score += 1;
      if (hit.ym) score += 1;
      if (!best || score > best.score) best = { rowIdx: r, headers: headers, mapping: mapping, score: score, hit: hit };
    }
    if (!best || best.score < 4) return null;
    if (kind === 'bill') {
      if (!best.hit.room && !best.hit.ym) return null;
    } else if (!best.hit.room && !best.hit.name) {
      return null;
    }
    return best;
  }

  // 세입자 가져오기에 올라온 시트가 관리비 내역 시트인지 판별
  function looksLikeBillSheet(headers) {
    const bm = autoMapBillHeaders(headers);
    const hit = {};
    bm.forEach(function (f) { if (f) hit[f] = true; });
    if (hit.ym) return true;
    const itemKeys = ['water', 'electric', 'internet', 'parking', 'cleaning', 'other'];
    let n = 0;
    itemKeys.forEach(function (k) { if (hit[k]) n++; });
    return n >= 2;
  }

  // 관리비 가져오기에 올라온 시트가 세입자 목록 시트인지 판별
  function looksLikeTenantSheet(headers) {
    const tm = autoMapHeaders(headers);
    const hit = {};
    tm.forEach(function (f) { if (f) hit[f] = true; });
    return !!(hit.deposit || hit.rent || hit.leaseStart || hit.leaseEnd);
  }

  function isRepeatedHeaderRow(raw, headers) {
    let hits = 0, total = 0;
    for (let i = 0; i < headers.length; i++) {
      const h = headers[i];
      if (!h || /^\(열 [A-Z]+\)$/.test(h)) continue;
      const cell = cellToText(raw[i]);
      if (!cell) continue;
      total++;
      if (normHdr(cell) === normHdr(h)) hits++;
    }
    return total >= 2 && hits === total;
  }

  function countDataRows(aoa, headerRowIdx) {
    let count = 0;
    for (let r = headerRowIdx + 1; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row) continue;
      let has = false;
      for (let c = 0; c < row.length; c++) { if (row[c] !== '' && row[c] != null) { has = true; break; } }
      if (has) count++;
    }
    return count;
  }

  function multiSummaryHtml(st) {
    const sheets = st.sheets || [];
    const files = st.files || [];
    const included = sheets.filter(function (s) { return s.included; });
    const recognized = included.reduce(function (n, s) { return n + (s.dataRowCount || 0); }, 0);
    const selectAction = st.selectAction || 'import-select-sheet';
    return '' +
      '<div class="multi-summary">' +
        '<span class="multi-badge" id="' + esc(st.badgeId || 'importSummaryBadge') + '">총 ' + files.length + '개 파일 · ' + sheets.length + '개 시트 · ' + recognized + '건 인식</span>' +
        '<ul class="sheet-chip-list">' +
          sheets.map(function (s) {
            const cls = 'sheet-chip ' + (s.included ? 'ok' : 'skip') + (s.id === st.activeId ? ' active' : '');
            const inner = '<b>' + esc(s.label) + '</b><span>' +
              (s.included ? ((s.dataRowCount || 0) + '건' + (s.warn ? ' · ' + esc(s.warn) : '')) : ('제외 · ' + esc(s.reason || '사용 안 함'))) +
              '</span>';
            if (s.included) {
              return '<li><button type="button" class="' + cls + '" data-action="' + selectAction + '" data-sid="' + esc(s.id) + '" title="' + esc(s.label) + '">' + inner + '</button></li>';
            }
            return '<li><span class="' + cls + '" title="' + esc(s.label) + '">' + inner + '</span></li>';
          }).join('') +
        '</ul>' +
      '</div>';
  }

  /* ============================================================
     11-A-1. 세입자 엑셀 일괄 가져오기 (다중 파일 + 멀티 시트)
     ============================================================ */
  function renderExcelTab() {
    const view = document.getElementById('view');
    if (ui.excelTab !== 'bills') ui.excelTab = 'tenants';
    const isBills = ui.excelTab === 'bills';
    const srcPaste = !isBills && ui.excelImportSrc === 'paste';

    const tabsHtml = '<div class="xtabs" role="tablist" aria-label="엑셀 가져오기 종류">' +
      '<button type="button" class="xtab' + (!isBills ? ' active' : '') + '" data-action="excel-tab" data-xtab="tenants"><span class="xtab-no">1</span> 세입자 목록 가져오기</button>' +
      '<button type="button" class="xtab' + (isBills ? ' active' : '') + '" data-action="excel-tab" data-xtab="bills"><span class="xtab-no">2</span> 관리비·수납 내역 가져오기</button>' +
      '</div>';

    let gridHtml = '';
    if (!isBills) {
      gridHtml = '' +
        '<div class="excel-grid">' +
          '<div class="card">' +
            '<div class="card-head"><div><h3>① 기존 세입자 리스트 가져오기</h3><p class="sub">엑셀 파일을 올리거나, 기존 주택관리 프로그램·웹 표·엑셀에서 마우스로 드래그해 복사(Ctrl+C)한 표를 붙여넣기(Ctrl+V)해 이관합니다. <b>여러 파일·모든 시트</b>를 한 번에 합치고, <b>주소·건물명</b> 열을 기준으로 건물을 자동 분류합니다. 매핑은 다음 단계에서 수정할 수 있어요.</p></div></div>' +
            '<div class="import-src-switch" role="tablist" aria-label="가져오기 방법">' +
              '<button type="button" class="isrc-btn' + (!srcPaste ? ' active' : '') + '" data-action="import-src" data-src="file">📁 파일 업로드</button>' +
              '<button type="button" class="isrc-btn' + (srcPaste ? ' active' : '') + '" data-action="import-src" data-src="paste">📋 표 긁어서 붙여넣기 (Ctrl+C → Ctrl+V)</button>' +
            '</div>' +
            (!srcPaste ? (
              '<div id="importDrop" class="dropzone">' +
                '<div class="dz-icon">📥</div>' +
                '<b>엑셀 파일을 여기로 끌어다 놓으세요 (여러 파일 동시 선택 가능)</b>' +
                '<span>.xlsx · .xls · .csv 지원 · 모든 시트를 자동으로 순회해 병합합니다</span>' +
                '<label class="btn primary">파일 선택<input type="file" id="importFile" accept=".xlsx,.xls,.csv" multiple hidden></label>' +
              '</div>'
            ) : (
              '<div id="importPastePane" class="paste-pane">' +
                '<textarea id="importPasteText" class="paste-area" rows="7" spellcheck="false" placeholder="기존 주택관리 프로그램 · 웹 브라우저 표 · 엑셀에서 마우스로 드래그해 Ctrl+C 한 뒤, 여기를 클릭하고 Ctrl+V 하세요.&#10;예) 건물명\t주소\t호수\t세입자명\t연락처&#10;     행복빌\t대전 서구 샘플로 11\t101\t김가상\t010-0000-1001&#10;헤더(제목 줄)가 없어도 내용을 보고 열을 자동으로 추정합니다.">' + esc(ui.excelPasteText || '') + '</textarea>' +
                '<div class="paste-actions">' +
                  '<button type="button" class="btn primary" data-action="paste-parse">🔍 표 인식하기</button>' +
                  '<button type="button" class="btn ghost" data-action="paste-clear">지우기</button>' +
                  '<span class="paste-hint">탭(TSV) · 쉼표(CSV) · 파이프(|) · 2칸 이상 공백 모두 인식 · 붙여넣기(Ctrl+V) 하면 바로 인식됩니다</span>' +
                '</div>' +
              '</div>'
            )) +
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
    } else {
      gridHtml = '' +
        '<div class="excel-grid">' +
          '<div class="card">' +
            '<div class="card-head"><div><h3>② 관리비·수납 내역 가져오기</h3><p class="sub">기존에 쓰던 월별 관리비 부과·수납 내역 엑셀을 올려 과거 청구 기록을 한 번에 이관합니다. <b>청구월 · 건물명 · 호수</b>는 필수, 금액 항목·납부상태 등은 자동으로 매칭됩니다. <b>여러 파일·모든 시트</b>를 자동으로 순회해 합치며, 시트 이름이 건물명(<b>해오름빌</b>)이거나 월(<b>2026-11</b>)이면 기본값으로 자동 연결합니다.</p></div></div>' +
            '<div id="billImportDrop" class="dropzone">' +
              '<div class="dz-icon">📥</div>' +
              '<b>관리비·수납 내역 엑셀 파일을 여기로 끌어다 놓으세요 (여러 파일 동시 선택 가능)</b>' +
              '<span>.xlsx · .xls · .csv 지원 · 예: 청구월, 건물명, 호수, 기본관리비, 수도, 전기, 인터넷, 주차, 청소, 기타, 합계(총청구액), 납부상태, 납부액</span>' +
              '<label class="btn primary">파일 선택<input type="file" id="billImportFile" accept=".xlsx,.xls,.csv" multiple hidden></label>' +
            '</div>' +
            '<div id="billImportPanel"></div>' +
          '</div>' +
          '<div class="stack">' +
            '<div class="card">' +
              '<h3>관리비 내역 샘플 엑셀 (.xlsx)</h3>' +
              '<p class="sub">샘플 데이터의 건물·세대와 같은 관리비 내역 2개월치(2026-10 · 2026-11)가 들어 있는 표준 서식입니다. 그대로 올리면 자동 매칭되어 이관됩니다.</p>' +
              '<button type="button" class="btn" data-action="download-bill-template">📄 관리비 내역 샘플 엑셀 다운로드</button>' +
            '</div>' +
            '<div class="card">' +
              '<h3>현재 데이터 엑셀 내보내기</h3>' +
              '<p class="sub">세입자 목록과 모든 월의 관리비 청구·수납 내역을 시트별 엑셀 파일로 저장합니다. 2번째 시트(<b>관리비 청구내역</b>)는 이 화면으로 그대로 다시 올려도 이관됩니다.</p>' +
              '<button type="button" class="btn" data-action="export-xlsx">📊 전체 데이터 엑셀(.xlsx) 내보내기</button>' +
            '</div>' +
            '<div class="card">' +
              '<h3>JSON 백업 · 복원</h3>' +
              '<p class="sub">업체 설정·건물·세입자·청구 기록 전체를 JSON 파일로 백업하고 다른 기기에서 그대로 복원합니다.</p>' +
              '<div class="btn-row">' +
                '<button type="button" class="btn" data-action="backup-json">JSON 백업 다운로드</button>' +
                '<button type="button" class="btn" data-action="restore-json">JSON 복원</button>' +
                '<input type="file" id="restoreJsonFile" accept=".json,application/json" hidden>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    view.innerHTML = '' +
      '<div class="page-head">' +
        '<div><h2>엑셀 가져오기 · 내보내기</h2><p class="sub">기존에 쓰던 세입자 리스트와 관리비·수납 내역(엑셀·CSV)을 그대로 올려 이관하고, 전체 데이터를 백업하세요. 여러 파일·여러 시트를 한 번에 올려도 자동으로 병합됩니다. 모든 처리는 브라우저 안에서 이뤄지며 파일이 외부로 전송되지 않습니다.</p></div>' +
      '</div>' +
      tabsHtml + gridHtml;

    if (!isBills) {
      const drop = view.querySelector('#importDrop');
      const fileInput = view.querySelector('#importFile');
      if (fileInput) {
        fileInput.addEventListener('change', function () {
          if (fileInput.files && fileInput.files.length) handleImportFiles(Array.prototype.slice.call(fileInput.files));
          fileInput.value = '';
        });
      }
      if (drop) {
        ['dragenter', 'dragover'].forEach(function (ev) {
          drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.add('dragging'); });
        });
        ['dragleave', 'dragend'].forEach(function (ev) {
          drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.remove('dragging'); });
        });
        drop.addEventListener('drop', function (e) {
          e.preventDefault(); e.stopPropagation(); drop.classList.remove('dragging');
          const fs = e.dataTransfer && e.dataTransfer.files ? Array.prototype.slice.call(e.dataTransfer.files) : [];
          if (fs.length) handleImportFiles(fs);
        });
      }
      const pasteArea = view.querySelector('#importPasteText');
      if (pasteArea) {
        pasteArea.addEventListener('input', function () { ui.excelPasteText = pasteArea.value; });
        pasteArea.addEventListener('paste', function () {
          // 붙여넣기(Ctrl+V) 즉시 인식
          setTimeout(function () {
            ui.excelPasteText = pasteArea.value;
            if (String(ui.excelPasteText || '').trim()) parsePastedImport();
          }, 80);
        });
      }
      renderImportPanel();
    } else {
      const billDrop = view.querySelector('#billImportDrop');
      const billFile = view.querySelector('#billImportFile');
      billFile.addEventListener('change', function () {
        if (billFile.files && billFile.files.length) handleBillImportFiles(Array.prototype.slice.call(billFile.files));
        billFile.value = '';
      });
      ['dragenter', 'dragover'].forEach(function (ev) {
        billDrop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); billDrop.classList.add('dragging'); });
      });
      ['dragleave', 'dragend'].forEach(function (ev) {
        billDrop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); billDrop.classList.remove('dragging'); });
      });
      billDrop.addEventListener('drop', function (e) {
        e.preventDefault(); e.stopPropagation(); billDrop.classList.remove('dragging');
        const fs = e.dataTransfer && e.dataTransfer.files ? Array.prototype.slice.call(e.dataTransfer.files) : [];
        if (fs.length) handleBillImportFiles(fs);
      });
      renderBillImportPanel();
    }
  }

  function analyzeTenantSheet(fileName, sheetName, ws) {
    const aoa = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
    let maxCols = 0;
    aoa.forEach(function (r) { if (r && r.length > maxCols) maxCols = r.length; });
    const meta = parseSheetNameMeta(sheetName);
    const sh = {
      id: 'ts' + (++_sheetSeq),
      fileName: fileName || '업로드 파일',
      sheetName: sheetName,
      label: (fileName ? fileName + ' › ' : '') + sheetName,
      aoa: aoa,
      headerRowIdx: 0,
      headers: [],
      mapping: [],
      defaultBuilding: meta.building || '',
      included: false,
      reason: '',
      warn: '',
      dataRowCount: 0
    };
    if (!aoa.length) { sh.reason = '빈 시트'; return sh; }
    const det = detectHeaderRow(aoa, maxCols, 'tenant');
    if (!det) { sh.reason = '헤더 행 인식 불가'; return sh; }
    sh.headerRowIdx = det.rowIdx;
    sh.headers = det.headers;
    sh.mapping = det.mapping;
    if (looksLikeBillSheet(sh.headers)) { sh.reason = '관리비 내역 시트로 판단되어 제외'; return sh; }
    const count = countDataRows(aoa, det.rowIdx);
    sh.dataRowCount = count;
    if (!count) { sh.reason = '데이터 행 없음'; return sh; }
    sh.included = true;
    if (!det.hit.building && !det.hit.address && !sh.defaultBuilding) sh.warn = '건물명·주소 열·기본값 없음 → 매핑 화면에서 입력';
    else if (!det.hit.building && det.hit.address) sh.warn = '주소 열 인식 → 주소로 건물 자동 분류';
    else if (!det.hit.building && sh.defaultBuilding) sh.warn = '시트명 → 건물명 자동';
    return sh;
  }

  /* ============================================================
     11-A-2. 표 긁어서 붙여넣기 (Ctrl+C → Ctrl+V 텍스트 → 세입자 이관)
     ============================================================ */
  // 구분자(탭·쉼표·파이프) DSV 파서 — 큰따옴표로 감싼 칸(줄바꿈 포함)도 처리
  function parseDelimitedDSV(text, delim) {
    const rows = [];
    let row = [], cell = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += ch;
      } else if (ch === '"' && cell.trim() === '') {
        inQ = true; cell = '';
      } else if (ch === delim) {
        row.push(cell); cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map(function (r) { return r.map(function (c) { return String(c).trim(); }); });
  }

  function cleanPastedRows(rows) {
    const out = [];
    (rows || []).forEach(function (r) {
      if (!r) return;
      const cells = r.map(function (c) { return String(c == null ? '' : c).replace(/\u00a0/g, ' ').trim(); });
      while (cells.length > 1 && cells[cells.length - 1] === '') cells.pop();
      if (cells.some(function (c) { return c !== ''; })) out.push(cells);
    });
    return out;
  }

  function scorePastedDelimiter(text, delim, isSpace) {
    let rows;
    if (isSpace) {
      rows = text.split(/\r?\n|\r/).map(function (l) { return l.trim() ? l.trim().split(/\s{2,}/) : []; });
    } else {
      rows = parseDelimitedDSV(text, delim);
    }
    rows = cleanPastedRows(rows);
    if (!rows.length) return { score: 0, cols: 0, rows: [] };
    const counts = {};
    rows.forEach(function (r) { counts[r.length] = (counts[r.length] || 0) + 1; });
    let modeCols = 0, modeCount = 0;
    Object.keys(counts).forEach(function (k) {
      const n = Number(k);
      if (n >= 2 && counts[k] > modeCount) { modeCols = n; modeCount = counts[k]; }
    });
    if (modeCols < 2) return { score: 0, cols: 0, rows: rows };
    return { score: modeCount, cols: modeCols, rows: rows };
  }

  // 클립보드 표 텍스트 → 2차원 배열 (탭 TSV · 파이프 | · 쉼표 CSV · 2칸 이상 공백 자동 감지)
  function parsePastedTableText(text) {
    const src = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\u00a0/g, ' ');
    const cands = [
      { delim: '\t', label: '탭(TSV)' },
      { delim: '|', label: '파이프(|)' },
      { delim: ',', label: '쉼표(CSV)' },
      { delim: null, isSpace: true, label: '공백' }
    ];
    let best = null;
    cands.forEach(function (c) {
      const r = scorePastedDelimiter(src, c.delim, c.isSpace);
      if (r.score > 0 && (!best || r.score > best.score)) best = { score: r.score, rows: r.rows, label: c.label };
    });
    let aoa;
    if (best) aoa = cleanPastedRows(best.rows);
    else {
      aoa = cleanPastedRows(src.split(/\r?\n|\r/).map(function (l) { return [l]; }));
      best = { label: '구분자 없음' };
    }
    let maxCols = 0;
    aoa.forEach(function (r) { if (r.length > maxCols) maxCols = r.length; });
    return { aoa: aoa, delimiterLabel: best.label, maxCols: maxCols };
  }

  // 헤더가 없는 표: 데이터 내용만 보고 열(A, B, C...)의 의미를 자동 추정 (매핑 드롭다운에서 언제든 수정)
  function guessMappingFromData(aoa, startRow, colCount) {
    const map = [];
    for (let i = 0; i < colCount; i++) map.push('');
    const rows = aoa.slice(startRow).filter(function (r) {
      return r && r.some(function (c) { return strVal(c) !== ''; });
    }).slice(0, 40);
    if (!rows.length) return map;

    const used = {};
    const assign = function (col, key) {
      if (col == null || col < 0 || map[col] || used[key]) return false;
      map[col] = key; used[key] = true; return true;
    };

    const stats = [];
    for (let c = 0; c < colCount; c++) {
      const vals = rows.map(function (r) { return strVal(r[c]); }).filter(function (v) { return v !== ''; });
      const n = vals.length || 1;
      const ratio = function (re) { return vals.filter(function (v) { return re.test(v); }).length / n; };
      const nums = vals.map(function (v) { return Number(String(v).replace(/[^\d.\-]/g, '')); }).filter(function (x) { return String(x) !== '' && isFinite(x); });
      stats.push({
        n: vals.length,
        phone: ratio(/^0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}$/),
        date: ratio(/^(19|20)\d{2}[-\/.]\d{1,2}[-\/.]\d{1,2}$|^(19|20)\d{2}년\s*\d{1,2}월\s*\d{1,2}일$/),
        status: ratio(/^(입주|퇴실|거주|재실|공실|이사|계약중|만료|해지|재계약)$/),
        room: ratio(/^[A-Za-z가-힣]{0,2}\s?\d{1,4}\s?(호|동|층)?$/),
        money: ratio(/^[-+]?[\d,]+(\.\d+)?\s*원?$/),
        address: ratio(/(특별시|광역시|특별자치시|도)\s+\S*(시|군|구)|(로|길|번길|대로)\s*\d+|번지|\d+-\d+|\S+(읍|면|동)\s*\d/),
        building: ratio(/(빌라|빌리지|빌|하우스|아파트|맨션|타운|오피스텔|빌딩|파크|캐슬|하임|팰리스|자이|래미안|힐스|포레|루체|센트럴|스카이|코아|마을|홈스|스위트|가든|더샵|아이파크|위브|시티|밸리|고시원|원룸|투룸)(\s*\d+)?$|^\d+\s?동$/),
        nameLike: ratio(/^[가-힣]{2,4}$/),
        text: ratio(/[가-힣A-Za-z]/),
        avg: nums.length ? nums.reduce(function (s, x) { return s + x; }, 0) / nums.length : 0
      });
    }
    const bestCol = function (metric, min) {
      let bc = -1, bv = min == null ? 0 : min;
      for (let c = 0; c < colCount; c++) {
        if (map[c]) continue;
        if (stats[c][metric] > bv) { bv = stats[c][metric]; bc = c; }
      }
      return bc;
    };

    // 1) 연락처
    assign(bestCol('phone', 0.6), 'phone');
    // 2) 날짜 → 계약시작일, 계약종료일 (열 순서대로)
    const dateCols = [];
    for (let c = 0; c < colCount; c++) if (!map[c] && stats[c].date >= 0.6) dateCols.push(c);
    if (dateCols.length) assign(dateCols[0], 'leaseStart');
    if (dateCols.length > 1) assign(dateCols[1], 'leaseEnd');
    // 3) 상태
    assign(bestCol('status', 0.6), 'status');
    // 4) 주소(도로명·지번 형태) — 건물명보다 먼저
    assign(bestCol('address', 0.5), 'address');
    // 5) 건물명 (빌라·아파트 등 이름 형태 또는 101동)
    assign(bestCol('building', 0.4), 'building');
    // 6) 호수 (짧은 숫자 · 101호 형태)
    const roomCols = [];
    for (let c = 0; c < colCount; c++) if (!map[c] && stats[c].room >= 0.6 && !(stats[c].money >= 0.6 && stats[c].avg >= 10000)) roomCols.push(c);
    if (roomCols.length) {
      roomCols.sort(function (a, b) { return stats[a].avg - stats[b].avg; });
      assign(roomCols[0], 'room');
    }
    // 7) 금액 열 → 보증금 → 월세 → 기본관리비 (평균 금액이 큰 순서)
    const moneyCols = [];
    for (let c = 0; c < colCount; c++) if (!map[c] && stats[c].money >= 0.7 && stats[c].avg >= 1000) moneyCols.push(c);
    moneyCols.sort(function (a, b) { return stats[b].avg - stats[a].avg; });
    if (moneyCols.length) assign(moneyCols[0], 'deposit');
    if (moneyCols.length > 1) assign(moneyCols[1], 'rent');
    if (moneyCols.length > 2) assign(moneyCols[2], 'baseFee');
    // 8) 세입자명 (2~4자 한글 이름)
    assign(bestCol('nameLike', 0.5), 'name');
    if (!used.name) assign(bestCol('text', 0.5), 'name');
    return map;
  }

  // 붙여넣은 표 텍스트를 기존 엑셀 시트와 같은 구조(sh)로 분석 — 이후 매핑·미리보기·등록 파이프라인을 그대로 재사용
  function analyzePastedText(text) {
    const parsed = parsePastedTableText(text);
    const aoa = parsed.aoa;
    const maxCols = parsed.maxCols;
    const sh = {
      id: 'ts' + (++_sheetSeq),
      fileName: '붙여넣은 표',
      sheetName: parsed.delimiterLabel + ' 구분',
      label: '붙여넣은 표 · ' + parsed.delimiterLabel + ' 구분 · ' + maxCols + '열 ' + aoa.length + '행',
      aoa: aoa,
      headerRowIdx: 0,
      headers: [],
      mapping: [],
      defaultBuilding: '',
      included: false,
      reason: '',
      warn: '',
      dataRowCount: 0,
      headerless: false,
      pasted: true
    };
    if (!aoa.length) { sh.reason = '붙여넣은 내용이 없습니다'; return sh; }
    if (maxCols < 2) { sh.reason = '열을 구분하지 못했습니다 (탭 · 쉼표 · 파이프 · 2칸 이상 공백으로 구분된 표를 붙여넣어 주세요)'; return sh; }
    const det = detectHeaderRow(aoa, maxCols, 'tenant');
    if (det) {
      sh.headerRowIdx = det.rowIdx;
      sh.headers = det.headers;
      sh.mapping = det.mapping;
      if (looksLikeBillSheet(sh.headers)) { sh.reason = '관리비 내역 표로 판단되어 제외'; return sh; }
    } else {
      // 헤더 없이 데이터만 긁어온 경우 — 첫 행부터 데이터로 보고 내용으로 열 자동 추정
      sh.headerless = true;
      sh.headerRowIdx = -1;
      sh.headers = buildHeadersFromRow(null, maxCols);
      sh.mapping = guessMappingFromData(aoa, 0, maxCols);
      sh.warn = '헤더 없음 · 내용으로 열 자동 추정 → 매핑에서 수정';
    }
    const count = countDataRows(aoa, sh.headerRowIdx);
    sh.dataRowCount = count;
    if (!count) { sh.reason = '데이터 행 없음'; return sh; }
    sh.included = true;
    const hit = {};
    sh.mapping.forEach(function (f) { if (f) hit[f] = true; });
    if (!hit.building && !hit.address && !sh.defaultBuilding) {
      sh.warn = (sh.warn ? sh.warn + ' · ' : '') + '건물명/주소 열 없음 → 매핑에서 입력';
    }
    return sh;
  }

  // 붙여넣기 칸의 텍스트를 읽어 importState(시트 1개)로 연결
  function parsePastedImport() {
    const ta = document.getElementById('importPasteText');
    const txt = ta ? ta.value : (ui.excelPasteText || '');
    ui.excelPasteText = txt;
    if (!String(txt || '').trim()) {
      showToast('붙여넣은 내용이 없습니다. 엑셀·표에서 복사(Ctrl+C)한 내용을 붙여넣어(Ctrl+V) 주세요.', 'error');
      return;
    }
    const sh = analyzePastedText(txt);
    importState = { files: ['붙여넣은 표'], sheets: [sh], activeId: sh.id, mode: 'append', source: 'paste' };
    renderImportPanel();
    if (sh.included) {
      showToast('붙여넣은 표 인식 완료 · ' + sh.dataRowCount + '건' + (sh.headerless ? ' (헤더 없음 — 내용으로 열 자동 추정)' : ''), 'success');
    } else {
      showToast('표를 인식하지 못했습니다: ' + (sh.reason || '내용을 확인해 주세요'), 'error');
    }
  }

  async function handleImportFiles(fileList) {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const files = Array.prototype.slice.call(fileList || []).filter(Boolean);
    if (!files.length) return;
    const okFiles = files.filter(function (f) { return /\.(xlsx|xls|csv)$/i.test(f.name || ''); });
    if (!okFiles.length) { showToast('엑셀(.xlsx, .xls) 또는 .csv 파일만 올릴 수 있습니다.', 'error'); return; }
    const sheets = [];
    const fileNames = [];
    const failed = [];
    for (let i = 0; i < okFiles.length; i++) {
      const file = okFiles[i];
      const fname = file.name || ('파일 ' + (i + 1));
      try {
        const buf = await file.arrayBuffer();
        const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
        if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('시트가 없습니다.');
        fileNames.push(fname);
        wb.SheetNames.forEach(function (sn) {
          try {
            sheets.push(analyzeTenantSheet(fname, sn, wb.Sheets[sn]));
          } catch (sheetErr) {
            console.error(sheetErr);
            sheets.push({ id: 'ts' + (++_sheetSeq), fileName: fname, sheetName: sn, label: fname + ' › ' + sn, aoa: [], headerRowIdx: 0, headers: [], mapping: [], defaultBuilding: '', included: false, reason: '시트 읽기 실패', warn: '', dataRowCount: 0 });
          }
        });
      } catch (err) {
        console.error(err);
        failed.push(fname);
      }
    }
    if (!sheets.length) {
      showToast('파일을 읽지 못했습니다' + (failed.length ? ': ' + failed.join(', ') : ''), 'error');
      return;
    }
    const firstInc = sheets.find(function (s) { return s.included; }) || sheets[0];
    importState = {
      files: fileNames,
      sheets: sheets,
      activeId: firstInc ? firstInc.id : '',
      mode: 'append'
    };
    renderImportPanel();
    const recognized = sheets.filter(function (s) { return s.included; }).reduce(function (n, s) { return n + (s.dataRowCount || 0); }, 0);
    showToast('총 ' + fileNames.length + '개 파일 · ' + sheets.length + '개 시트 · ' + recognized + '건 인식' +
      (failed.length ? ' · 읽기 실패 ' + failed.length + '개' : '') +
      (files.length > okFiles.length ? ' · 엑셀 아님 ' + (files.length - okFiles.length) + '개 제외' : ''), 'success');
  }

  // 기존 단일 파일 호출 호환
  function handleImportFile(file) { return handleImportFiles([file]); }

  function activeImportSheet() {
    if (!importState || !importState.sheets || !importState.sheets.length) return null;
    let sh = importState.sheets.find(function (s) { return s.id === importState.activeId; });
    if (!sh) sh = importState.sheets.find(function (s) { return s.included; }) || importState.sheets[0];
    if (sh) importState.activeId = sh.id;
    return sh;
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
        if (map[i] || !norm[i] || isIgnoredHeader(headers[i])) continue;
        if (syns.indexOf(norm[i]) >= 0) { map[i] = f.key; used[f.key] = true; break; }
      }
    });
    // 2차: 포함 관계 — 모든 필드의 동의어를 긴 것부터 비교
    //      (예: '건물주소'가 '건물'보다 먼저 검사되어 주소로 매핑됨)
    const pairs = [];
    FIELD_LIST.forEach(function (f) {
      (FIELD_SYNONYMS[f.key] || []).forEach(function (s) {
        const ns = normHdr(s);
        if (ns.length >= 2) pairs.push({ syn: ns, key: f.key });
      });
    });
    pairs.sort(function (a, b) { return b.syn.length - a.syn.length; });
    for (let i = 0; i < norm.length; i++) {
      if (map[i] || !norm[i] || isIgnoredHeader(headers[i])) continue;
      for (let j = 0; j < pairs.length; j++) {
        if (used[pairs[j].key]) continue;
        if (norm[i].indexOf(pairs[j].syn) >= 0) { map[i] = pairs[j].key; used[pairs[j].key] = true; break; }
      }
    }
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
    if (d.length === 10) {
      // 서울(02)은 지역번호가 2자리
      if (d.indexOf('02') === 0) return d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6);
      return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    }
    if (d.length === 9 && d.indexOf('02') === 0) return d.slice(0, 2) + '-' + d.slice(2, 5) + '-' + d.slice(5);
    return s.replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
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

  // 업로드된 모든 시트(포함 시트)에서 세입자 행을 병합해 만듬
  function buildImportRows() {
    if (!importState || !importState.sheets) return [];
    const existingKeys = {};
    state.tenants.forEach(function (t) { existingKeys['id:' + t.buildingId + '|' + normalizeRoom(t.room)] = true; });
    const seen = {};
    const rows = [];
    importState.sheets.filter(function (s) { return s.included; }).forEach(function (sh) {
      const aoa = sh.aoa || [];
      const mapping = sh.mapping || [];
      const idxOf = {};
      mapping.forEach(function (f, i) { if (f && idxOf[f] == null) idxOf[f] = i; });
      const defBuilding = String(sh.defaultBuilding || '').trim();
      const hasBldCol = idxOf.building != null;
      const hasAddrCol = idxOf.address != null;
      // 같은 표 안에서 바로 위 행의 건물명·주소를 빈칸에 자동으로 이어받기(Fill-down)
      let lastBuildingCell = '';
      let lastAddressCell = '';
      for (let r = sh.headerRowIdx + 1; r < aoa.length; r++) {
        const raw = aoa[r];
        if (!raw || raw.every(function (c) { return c === '' || c == null; })) continue;
        if (isRepeatedHeaderRow(raw, sh.headers || [])) { lastBuildingCell = ''; lastAddressCell = ''; continue; }
        const get = function (f) { return idxOf[f] != null ? raw[idxOf[f]] : ''; };
        let buildingCell = strVal(get('building'));
        let addressCell = strVal(get('address'));
        let buildingInherited = false;
        let addressInherited = false;
        // 호수·세입자명 등 실제 행 데이터가 있는 줄에만 적용 (완전 빈 행 제외)
        const rowHasData = ['room', 'name', 'phone', 'leaseStart', 'leaseEnd', 'deposit', 'rent', 'baseFee', 'status'].some(function (k) {
          return strVal(get(k)) !== '';
        });
        if (hasBldCol) {
          if (buildingCell) lastBuildingCell = buildingCell;
          else if (rowHasData && lastBuildingCell) { buildingCell = lastBuildingCell; buildingInherited = true; }
        }
        if (hasAddrCol) {
          if (addressCell) lastAddressCell = addressCell;
          else if (rowHasData && lastAddressCell) { addressCell = lastAddressCell; addressInherited = true; }
        }
        let bldName = buildingCell || defBuilding;
        let buildingAuto = !buildingCell && !!defBuilding && !buildingInherited;
        let nameFromAddress = false;
        // 건물명이 비어 있고 주소만 있으면 주소를 건물명으로 자동 채움
        if (!bldName && addressCell) { bldName = addressCell; nameFromAddress = true; }
        // 주소·건물명 기준으로 기존 건물 탐색 (같은 이름 + 다른 주소 → 다른 건물)
        const matched = (bldName || addressCell) ? findBuildingForImport(bldName, addressCell) : null;
        const groupKey = matched ? ('id:' + matched.id) : ('new:' + normBldKey(bldName) + '|' + normBldKey(addressCell));
        const rec = {
          building: bldName,
          buildingAuto: buildingAuto,
          buildingInherited: buildingInherited,
          addressInherited: addressInherited,
          nameFromAddress: nameFromAddress,
          address: addressCell,
          matchedBuildingId: matched ? matched.id : '',
          groupKey: groupKey,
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
          sheetLabel: sh.label,
          errors: [],
          dupFile: false,
          dupExisting: false
        };
        if (!rec.building) rec.errors.push('건물명·주소 누락');
        if (!rec.room) rec.errors.push('호수 누락');
        if (!rec.name) rec.errors.push('세입자명 누락');
        if (rec.rawStatus && /공실|빈방|빈호실|비어/.test(rec.rawStatus)) rec.errors.push('공실 행 제외');
        if (rec.leaseStart && rec.leaseEnd && rec.leaseStart > rec.leaseEnd) rec.errors.push('종료일이 시작일보다 빠름');
        const key = rec.groupKey + '|' + rec.room;
        if (rec.building && rec.room) {
          if (seen[key]) rec.dupFile = true;
          if (existingKeys[key]) rec.dupExisting = true;
          seen[key] = true;
        }
        rows.push(rec);
      }
    });
    return rows;
  }

  function renderImportPanel() {
    const panel = document.getElementById('importPanel');
    if (!panel) return;
    if (!importState) {
      panel.innerHTML = '<div class="import-empty">아직 불러온 파일이 없습니다. <b>파일 업로드</b> 또는 <b>표 긁어서 붙여넣기</b>로 시작하면 <b>열(컬럼) 매핑 → 미리보기·검증 → 일괄 등록</b> 순서로 진행됩니다. 여러 파일을 한 번에 올려도 시트별로 자동 병합되고, 건물명·주소가 섞여 있어도 건물별로 자동 분류됩니다. 표준 양식은 오른쪽 <b>② 샘플 엑셀</b>에서 받을 수 있어요.</div>';
      return;
    }
    const sheets = importState.sheets || [];
    const includedSheets = sheets.filter(function (s) { return s.included; });
    const sh = activeImportSheet();
    const parsed = buildImportRows();
    const errRows = parsed.filter(function (r) { return r.errors.length; });
    const dupFileRows = parsed.filter(function (r) { return !r.errors.length && r.dupFile; });
    const dupExistingRows = parsed.filter(function (r) { return !r.errors.length && !r.dupFile && r.dupExisting; });
    const importable = parsed.filter(function (r) {
      if (r.errors.length || r.dupFile) return false;
      if (importState.mode === 'append' && r.dupExisting) return false;
      return true;
    });

    const isPasteSrc = importState.source === 'paste';
    const fileNames = importState.files || [];
    const fileChip = '' +
      '<div class="file-chip">' +
        '<span class="file-ico">' + (isPasteSrc ? '📋' : '📄') + '</span>' +
        '<div class="file-meta"><b>' + esc(fileNames.length > 2 ? (fileNames.slice(0, 2).join(', ') + ' 외 ' + (fileNames.length - 2) + '개') : fileNames.join(', ')) + '</b><span>' + esc(isPasteSrc && sh ? sh.label : fileNames.join(' · ')) + '</span></div>' +
        '<button type="button" class="btn sm ghost" data-action="clear-import">' + (isPasteSrc ? '다른 표 붙여넣기' : '다른 파일') + '</button>' +
      '</div>';

    const summary = multiSummaryHtml({ sheets: sheets, files: fileNames, activeId: sh ? sh.id : '', selectAction: 'import-select-sheet', badgeId: 'importSummaryBadge' });

    if (!sh) {
      panel.innerHTML = fileChip + summary +
        '<div class="warn-box">인식 가능한 시트가 없습니다. 각 시트의 제외 사유를 확인해 주세요. (빈 시트 · 헤더 행 없음 · 관리비 내역 시트 등)</div>';
      return;
    }

    const aoa = sh.aoa || [];
    const headers = sh.headers || [];
    const mapping = sh.mapping || [];
    const firstDataRow = aoa[sh.headerRowIdx + 1] || [];

    const selectable = includedSheets.length ? includedSheets : sheets;
    const sheetOptions = selectable.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === sh.id ? ' selected' : '') + '>' +
        esc(s.label) + ' · ' + (s.included ? ((s.dataRowCount || 0) + '건') : ('제외: ' + (s.reason || ''))) + '</option>';
    }).join('');

    const mapRows = headers.map(function (h, i) {
      const sample = firstDataRow ? firstDataRow[i] : '';
      const opts = ['<option value="">— 무시(사용 안 함) —</option>'].concat(FIELD_LIST.map(function (f) {
        return '<option value="' + f.key + '"' + (mapping[i] === f.key ? ' selected' : '') + '>' + f.label + (REQ_FIELDS[f.key] ? ' (필수)' : '') + '</option>';
      })).join('');
      return '<div class="map-row">' +
        '<div class="map-src"><span class="col-badge">' + colLetter(i) + '</span><div><b>' + esc(h) + '</b><small>예: ' + esc(cellPreview(sample)) + '</small></div></div>' +
        '<span class="map-arrow">→</span>' +
        '<select class="input map-select" data-map-col="' + i + '">' + opts + '</select>' +
      '</div>';
    }).join('');

    const mappedFields = {};
    mapping.forEach(function (f, i) { if (f && mappedFields[f] == null) mappedFields[f] = i; });
    const missingReq = [];
    if (mappedFields.room == null) missingReq.push('room');
    if (mappedFields.name == null) missingReq.push('name');
    if (mappedFields.building == null && mappedFields.address == null && !String(sh.defaultBuilding || '').trim()) missingReq.push('building');
    const missingReqLabel = function (f) { return f === 'building' ? '건물명(또는 주소)' : FIELD_LABEL[f]; };

    // 주소·건물명별 자동 그룹핑 결과 (미리보기 상단 요약)
    const groupList = [];
    const groupMap = {};
    parsed.forEach(function (r) {
      if (!r.building) return;
      const gk = r.groupKey;
      if (!groupMap[gk]) { groupMap[gk] = { building: r.building, address: r.address, count: 0, matched: !!r.matchedBuildingId }; groupList.push(groupMap[gk]); }
      groupMap[gk].count += 1;
    });
    const groupHtml = groupList.length ? ('<div class="bld-group-wrap"><div class="bld-group-title">주소·건물명별 자동 분류 <b>' + groupList.length + '동</b></div><div class="bld-group-list">' + groupList.map(function (g) {
      return '<span class="bld-group-chip ' + (g.matched ? 'existing' : 'new') + '"><b>' + esc(g.building) + '</b>' + (g.address ? '<i>' + esc(g.address) + '</i>' : '') + '<em>' + g.count + '건 · ' + (g.matched ? '기존 건물' : '새 건물') + '</em></span>';
    }).join('') + '</div></div>') : '';

    const previewRows = parsed.slice(0, 40).map(function (r, i) {
      let tag, trClass = '';
      if (r.errors.length) { tag = '<span class="err-tag">오류: ' + esc(r.errors.join(', ')) + '</span>'; trClass = 'err-row'; }
      else if (r.dupFile) { tag = '<span class="dup-tag">파일 내 중복 · 건너뜀</span>'; trClass = 'dup-row'; }
      else if (importState.mode === 'append' && r.dupExisting) { tag = '<span class="dup-tag">기존 중복 · 건너뜀</span>'; trClass = 'dup-row'; }
      else { tag = '<span class="ok-tag">정상</span>'; }
      return '<tr class="' + trClass + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + esc(r.sheetLabel || '-') + '</td>' +
        '<td>' + esc(r.building || '-') + (r.nameFromAddress ? '<span class="row-note">주소 → 건물명 자동</span>' : r.buildingInherited ? '<span class="row-note">위 행 건물명 자동 채움</span>' : r.buildingAuto ? '<span class="row-note">시트명 자동</span>' : '') + '</td>' +
        '<td>' + (r.address ? esc(r.address) : '-') + (r.addressInherited ? '<span class="row-note">위 행 주소 자동 채움</span>' : '') + ((r.building || r.address) ? (r.matchedBuildingId ? '<span class="row-note match">기존 건물에 연결</span>' : '<span class="row-note new">새 건물로 생성</span>') : '') + '</td>' +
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
      fileChip +
      summary +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">1</span><h4>시트 선택</h4>' +
          '<span class="small muted">인식 시트 ' + includedSheets.length + '개 / 전체 ' + sheets.length + '개 · 시트마다 헤더 행을 자동 탐지해 병합합니다</span></div>' +
        '<select id="importSheet" class="input">' + sheetOptions + '</select>' +
      '</div>' +
      (sh.included ? ('' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">2</span><h4>열(컬럼) 매핑</h4>' +
          '<span class="small muted">' + esc(sh.label) + ' · ' + (sh.headerless ? '헤더 없음(1행부터 데이터 · 내용으로 열 자동 추정)' : ('헤더 ' + (sh.headerRowIdx + 1) + '행')) + ' · ' + headers.length + '개 열</span></div>' +
        '<div class="map-list">' + mapRows + '</div>' +
        '<div class="default-map-row">' +
          '<label for="importDefaultBuilding"><b>건물명 기본값 (스마트 보정)</b><span>건물명 열이 비었거나 열이 없을 때 이 값으로 채웁니다. 주소 열만 있으면 주소를 건물명으로 자동 채우고, 같은 이름이라도 주소가 다르면 다른 건물로 분류합니다.</span></label>' +
          '<input id="importDefaultBuilding" class="input" type="text" value="' + esc(sh.defaultBuilding || '') + '" placeholder="예: 해오름빌">' +
        '</div>' +
        (missingReq.length ? '<div class="warn-box">필수 항목이 매핑되지 않았습니다: ' + missingReq.map(missingReqLabel).join(', ') + '</div>' : '') +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">3</span><h4>미리보기 · 검증</h4>' +
          '<span class="small muted">전체 시트 병합 · 등록 가능 <b>' + importable.length + '건</b>' +
          (groupList.length ? ' · 건물 ' + groupList.length + '동' : '') +
          (errRows.length ? ' · 오류 ' + errRows.length + '건' : '') +
          (dupExistingRows.length ? ' · 기존 중복 ' + dupExistingRows.length + '건' : '') +
          (dupFileRows.length ? ' · 파일 내 중복 ' + dupFileRows.length + '건' : '') + '</span></div>' +
        groupHtml +
        '<div class="table-wrap preview-wrap"><table class="data-table preview-table">' +
          '<thead><tr><th>#</th><th>출처 (파일 › 시트)</th><th>건물명</th><th>주소</th><th>호수</th><th>세입자명</th><th>연락처</th><th class="num">보증금</th><th class="num">월세</th><th class="num">기본관리비</th><th>계약시작일</th><th>계약종료일</th><th>상태</th><th>검증</th></tr></thead>' +
          '<tbody>' + (previewRows || '<tr><td colspan="14" class="muted" style="text-align:center;padding:18px">표시할 행이 없습니다.</td></tr>') + '</tbody>' +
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
      '</div>') : ('<div class="warn-box">선택한 시트는 제외되었습니다: ' + esc(sh.reason || '사용 안 함') + '</div>'));
  }

  function performImport() {
    if (!importState) return;
    const mode = importState.mode;
    const wasPaste = importState.source === 'paste';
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
      let addedBuildings = 0;
      const createdByKey = {};
      list.forEach(function (r) {
        // 주소·건물명 기준으로 기존 건물을 찾거나 새로 생성 (같은 이름 + 다른 주소 → 다른 건물)
        let b = findBuildingForImport(r.building, r.address);
        if (!b) {
          const bk = normBldKey(r.building) + '|' + normBldKey(r.address);
          b = createdByKey[bk];
          if (!b) { b = { id: uid('b'), name: r.building, address: r.address || '' }; state.buildings.push(b); createdByKey[bk] = b; addedBuildings += 1; }
        }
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
      if (wasPaste) ui.excelPasteText = '';
      ui.tab = 'tenants';
      ui.tenantBuilding = 'all';
      ui.tenantSearch = '';
      ui.tenantSelected = {};
      render();
      showToast(added + '건 등록 완료' + (addedBuildings ? ' · 새 건물 ' + addedBuildings + '동' : '') + (skippedDup ? ' · 중복 ' + skippedDup + '건 건너뜀' : '') + (skippedErr ? ' · 오류 ' + skippedErr + '건 제외' : ''), 'success');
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
      ['건물명', '주소', '호수', '세입자명', '연락처', '보증금', '월세', '기본관리비', '계약시작일', '계약종료일', '상태'],
      ['새빛빌', '가상시 미래구 새빛로 10', '101', '홍길동', '010-0000-9001', 10000000, 450000, 60000, '2026-01-01', '2027-12-31', '입주'],
      ['새빛빌', '가상시 미래구 새빛로 10', '102', '김가상', '010-0000-9002', 10000000, 450000, 60000, '2026-03-01', '2026-12-31', '입주'],
      ['새빛빌', '가상시 미래구 새빛로 10', '201', '이예시', '010-0000-9003', 15000000, 500000, 65000, '2025-06-01', '2027-05-31', '입주'],
      ['별빛하우스', '가상시 미래구 별빛길 20', '301', '박샘플', '010-0000-9004', 8000000, 400000, 55000, '2026-02-15', '2026-11-30', '퇴실']
    ];
    const ws = window.XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 14 }, { wch: 24 }, { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 8 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '세입자 목록');
    const guide = [
      ['빌라매니저 — 세입자 업로드 표준 양식 작성 안내'],
      ['1. 첫 번째 행은 반드시 헤더(열 이름)로 두세요. 헤더 이름이 같으면 자동으로 매핑됩니다.'],
      ['2. 필수 항목: 건물명(또는 주소), 호수, 세입자명'],
      ['3. 주소(선택): 같은 건물명이라도 주소가 다르면 서로 다른 건물로 분류됩니다. 건물명을 비우고 주소만 적어도 주소가 건물명이 됩니다.'],
      ['4. 연락처는 010-0000-0000 형식(문자)을 권장합니다.'],
      ['5. 계약시작일·계약종료일은 2026-01-01 형식 또는 엑셀 날짜 서식으로 입력하세요.'],
      ['6. 상태는 입주 / 퇴실 중 하나로 입력하세요. 비워 두면 입주로 처리됩니다.'],
      ['7. 금액은 숫자만 입력하세요. 쉼표나 "원"이 있어도 자동으로 정리됩니다.'],
      ['8. 이 샘플 파일을 그대로 업로드하면 가상의 건물 2동·4세대가 등록됩니다(퇴실 1세대 포함).']
    ];
    const ws2 = window.XLSX.utils.aoa_to_sheet(guide);
    ws2['!cols'] = [{ wch: 95 }];
    window.XLSX.utils.book_append_sheet(wb, ws2, '작성 안내');
    window.XLSX.writeFile(wb, '빌라매니저_세입자_업로드_샘플.xlsx');
    showToast('표준 샘플 엑셀을 다운로드했습니다.', 'success');
  }

  /* ---------- 관리비·수납 내역 엑셀 이관 ---------- */
  let billImportState = null;

  // 샘플 관리비 내역 (전부 가상 데이터) — [청구월, 건물명, 호수, 세입자명, 기본관리비, 수도, 전기, 인터넷, 주차, 청소, 기타, 납부상태, 부분납금액]
  const SAMPLE_BILL_IMPORT_ROWS = [
    ['2026-10', '해오름빌', '101', '김하늘', 60000, 14000, 24000, 15000, 10000, 10000, 0, '완납', 0],
    ['2026-10', '해오름빌', '102', '이서준', 60000, 16000, 28000, 15000, 0, 10000, 0, '부분납', 80000],
    ['2026-10', '해오름빌', '201', '박지민', 65000, 18000, 21000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-10', '해오름빌', '202', '최유나', 65000, 15000, 32000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-10', '해오름빌', '301', '정도윤', 70000, 17000, 26000, 15000, 0, 10000, 0, '미납', 0],
    ['2026-10', '해오름빌', '302', '강소율', 70000, 13000, 23000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-10', '해오름빌', '401', '조은우', 75000, 16000, 30000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-10', '해오름빌', '402', '윤채원', 75000, 15000, 27000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-10', '다온빌리지', '101', '임하준', 55000, 12000, 19000, 15000, 10000, 5000, 0, '완납', 0],
    ['2026-10', '다온빌리지', '102', '한지아', 55000, 14000, 22000, 15000, 0, 5000, 0, '완납', 0],
    ['2026-10', '다온빌리지', '201', '오세아', 58000, 13000, 20000, 15000, 0, 5000, 0, '부분납', 60000],
    ['2026-10', '다온빌리지', '202', '서도현', 58000, 15000, 25000, 15000, 0, 5000, 0, '완납', 0],
    ['2026-10', '다온빌리지', '301', '신예린', 60000, 12000, 18000, 15000, 0, 5000, 0, '완납', 0],
    ['2026-10', '다온빌리지', '302', '권태오', 60000, 14000, 21000, 15000, 0, 5000, 0, '미납', 0],
    ['2026-11', '해오름빌', '101', '김하늘', 60000, 14000, 24000, 15000, 10000, 10000, 0, '완납', 0],
    ['2026-11', '해오름빌', '102', '이서준', 60000, 16000, 28000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-11', '해오름빌', '201', '박지민', 65000, 18000, 21000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-11', '해오름빌', '202', '최유나', 65000, 15000, 32000, 15000, 0, 10000, 0, '부분납', 70000],
    ['2026-11', '해오름빌', '301', '정도윤', 70000, 17000, 26000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-11', '해오름빌', '302', '강소율', 70000, 13000, 23000, 15000, 0, 10000, 0, '미납', 0],
    ['2026-11', '해오름빌', '401', '조은우', 75000, 16000, 30000, 15000, 0, 10000, 0, '완납', 0],
    ['2026-11', '해오름빌', '402', '윤채원', 75000, 15000, 27000, 15000, 0, 10000, 3000, '완납', 0],
    ['2026-11', '다온빌리지', '101', '임하준', 55000, 12000, 19000, 15000, 10000, 5000, 0, '완납', 0],
    ['2026-11', '다온빌리지', '102', '한지아', 55000, 14000, 22000, 15000, 0, 5000, 0, '부분납', 50000],
    ['2026-11', '다온빌리지', '201', '오세아', 58000, 13000, 20000, 15000, 0, 5000, 0, '완납', 0],
    ['2026-11', '다온빌리지', '202', '서도현', 58000, 15000, 25000, 15000, 0, 5000, 0, '완납', 0],
    ['2026-11', '다온빌리지', '301', '신예린', 60000, 12000, 18000, 15000, 0, 5000, 0, '미납', 0],
    ['2026-11', '다온빌리지', '302', '권태오', 60000, 14000, 21000, 15000, 0, 5000, 0, '완납', 0]
  ];

  function autoMapBillHeaders(headers) {
    const map = headers.map(function () { return ''; });
    const used = {};
    const norm = headers.map(normHdr);
    // 1차: 헤더와 정확히 일치하는 동의어
    BILL_FIELD_LIST.forEach(function (f) {
      const syns = (BILL_FIELD_SYNONYMS[f.key] || []).map(normHdr);
      for (let i = 0; i < norm.length; i++) {
        if (map[i] || !norm[i]) continue;
        if (syns.indexOf(norm[i]) >= 0) { map[i] = f.key; used[f.key] = true; break; }
      }
    });
    // 2차: 포함 관계 — 긴 동의어가 먼저 (예: '관리비합계'→총청구액, '기본관리비'→기본관리비)
    const pairs = [];
    BILL_FIELD_LIST.forEach(function (f) {
      (BILL_FIELD_SYNONYMS[f.key] || []).forEach(function (s) {
        const ns = normHdr(s);
        if (ns.length >= 2) pairs.push({ syn: ns, key: f.key });
      });
    });
    pairs.sort(function (a, b) { return b.syn.length - a.syn.length; });
    for (let i = 0; i < norm.length; i++) {
      if (map[i] || !norm[i]) continue;
      for (let j = 0; j < pairs.length; j++) {
        if (used[pairs[j].key]) continue;
        if (norm[i].indexOf(pairs[j].syn) >= 0) { map[i] = pairs[j].key; used[pairs[j].key] = true; break; }
      }
    }
    return map;
  }

  function isBlankCell(v) { return v == null || String(v).trim() === ''; }

  function normalizeYm(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v.getTime())) return v.getFullYear() + '-' + pad2(v.getMonth() + 1);
    if (typeof v === 'number' && isFinite(v)) {
      if (v > 20000 && v < 80000 && window.XLSX && window.XLSX.SSF) {
        const o = window.XLSX.SSF.parse_date_code(v);
        if (o && o.y && o.m >= 1 && o.m <= 12) return o.y + '-' + pad2(o.m);
      }
      if (Math.floor(v) === v && v >= 190001 && v <= 299912) {
        const s6 = String(v);
        const mo = +s6.slice(4, 6);
        if (mo >= 1 && mo <= 12) return s6.slice(0, 4) + '-' + pad2(mo);
      }
    }
    let s = String(v).trim().replace(/[.\s]+$/, '');
    if (!s) return '';
    let m = /^(\d{4})\s*(?:년|[-.\/])\s*(\d{1,2})\s*(?:월)?(?:\s*[-.\/]?\s*\d{1,2}\s*일)?\s*(?:분|차)?$/.exec(s);
    if (!m) m = /^(\d{4})(\d{2})(?:\d{2})?$/.exec(s);
    if (!m) return '';
    const y = +m[1], mo = +m[2];
    if (y < 2000 || y > 2099 || mo < 1 || mo > 12) return '';
    return y + '-' + pad2(mo);
  }

  function normalizeBillStatus(v) {
    const s = strVal(v).toLowerCase().replace(/\s+/g, '');
    if (!s) return '';
    if (/부분|일부|partial/.test(s)) return 'partial';
    if (/미납|미완|미수납|미수|미입금|체납|연체|대기|예정|안함|안납|없음|unpaid|^x$|^n$|^no$/.test(s)) return 'unpaid';
    if (/완납|완불|완료|수납|입금|납부|paid|^o$|^y$|^yes$/.test(s)) return 'paid';
    return '';
  }

  function tenantMatchKey(buildingNameStr, room) {
    return String(buildingNameStr || '').replace(/\s+/g, '').toLowerCase() + '|' + normalizeRoom(room).toLowerCase();
  }

  function analyzeBillSheet(fileName, sheetName, ws) {
    const aoa = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
    let maxCols = 0;
    aoa.forEach(function (r) { if (r && r.length > maxCols) maxCols = r.length; });
    const meta = parseSheetNameMeta(sheetName);
    const sh = {
      id: 'bs' + (++_sheetSeq),
      fileName: fileName || '업로드 파일',
      sheetName: sheetName,
      label: (fileName ? fileName + ' › ' : '') + sheetName,
      aoa: aoa,
      headerRowIdx: 0,
      headers: [],
      mapping: [],
      defaultBuilding: meta.building || '',
      defaultYm: meta.ym || '',
      included: false,
      reason: '',
      warn: '',
      dataRowCount: 0
    };
    if (!aoa.length) { sh.reason = '빈 시트'; return sh; }
    const det = detectHeaderRow(aoa, maxCols, 'bill');
    if (!det) { sh.reason = '헤더 행 인식 불가'; return sh; }
    sh.headerRowIdx = det.rowIdx;
    sh.headers = det.headers;
    sh.mapping = det.mapping;
    const hasYmCol = !!det.hit.ym;
    if (!hasYmCol && !sh.defaultYm) {
      if (looksLikeTenantSheet(sh.headers)) { sh.reason = '세입자 목록 시트로 판단되어 제외 (청구월 없음)'; return sh; }
      const itemHits = ['base', 'water', 'electric', 'internet', 'parking', 'cleaning', 'other', 'total'].filter(function (k) { return det.hit[k]; }).length;
      if (itemHits < 2) { sh.reason = '청구월 열·시트명 월 없음'; return sh; }
      sh.warn = '청구월 기본값 입력 필요';
    }
    const count = countDataRows(aoa, det.rowIdx);
    sh.dataRowCount = count;
    if (!count) { sh.reason = '데이터 행 없음'; return sh; }
    sh.included = true;
    const warns = [];
    if (sh.warn) warns.push(sh.warn);
    if (!det.hit.ym && sh.defaultYm) warns.push('시트명 → 청구월 자동');
    if (!det.hit.building && sh.defaultBuilding) warns.push('시트명 → 건물명 자동');
    sh.warn = warns.join(' · ');
    return sh;
  }

  async function handleBillImportFiles(fileList) {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const files = Array.prototype.slice.call(fileList || []).filter(Boolean);
    if (!files.length) return;
    const okFiles = files.filter(function (f) { return /\.(xlsx|xls|csv)$/i.test(f.name || ''); });
    if (!okFiles.length) { showToast('엑셀(.xlsx, .xls) 또는 .csv 파일만 올릴 수 있습니다.', 'error'); return; }
    const sheets = [];
    const fileNames = [];
    const failed = [];
    for (let i = 0; i < okFiles.length; i++) {
      const file = okFiles[i];
      const fname = file.name || ('파일 ' + (i + 1));
      try {
        const buf = await file.arrayBuffer();
        const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
        if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('시트가 없습니다.');
        fileNames.push(fname);
        wb.SheetNames.forEach(function (sn) {
          try {
            sheets.push(analyzeBillSheet(fname, sn, wb.Sheets[sn]));
          } catch (sheetErr) {
            console.error(sheetErr);
            sheets.push({ id: 'bs' + (++_sheetSeq), fileName: fname, sheetName: sn, label: fname + ' › ' + sn, aoa: [], headerRowIdx: 0, headers: [], mapping: [], defaultBuilding: '', defaultYm: '', included: false, reason: '시트 읽기 실패', warn: '', dataRowCount: 0 });
          }
        });
      } catch (err) {
        console.error(err);
        failed.push(fname);
      }
    }
    if (!sheets.length) {
      showToast('파일을 읽지 못했습니다' + (failed.length ? ': ' + failed.join(', ') : ''), 'error');
      return;
    }
    const firstInc = sheets.find(function (s) { return s.included; }) || sheets[0];
    billImportState = {
      files: fileNames,
      sheets: sheets,
      activeId: firstInc ? firstInc.id : '',
      mode: 'merge'
    };
    renderBillImportPanel();
    const recognized = sheets.filter(function (s) { return s.included; }).reduce(function (n, s) { return n + (s.dataRowCount || 0); }, 0);
    showToast('총 ' + fileNames.length + '개 파일 · ' + sheets.length + '개 시트 · ' + recognized + '건 인식' +
      (failed.length ? ' · 읽기 실패 ' + failed.length + '개' : '') +
      (files.length > okFiles.length ? ' · 엑셀 아님 ' + (files.length - okFiles.length) + '개 제외' : ''), 'success');
  }

  // 기존 단일 파일 호출 호환
  function handleBillImportFile(file) { return handleBillImportFiles([file]); }

  function activeBillImportSheet() {
    if (!billImportState || !billImportState.sheets || !billImportState.sheets.length) return null;
    let sh = billImportState.sheets.find(function (s) { return s.id === billImportState.activeId; });
    if (!sh) sh = billImportState.sheets.find(function (s) { return s.included; }) || billImportState.sheets[0];
    if (sh) billImportState.activeId = sh.id;
    return sh;
  }

  // 업로드된 모든 시트(포함 시트)에서 관리비 행을 병합해 만듬
  function buildBillImportRows() {
    if (!billImportState || !billImportState.sheets) return [];
    const byKey = {};
    const byRoom = {};
    state.tenants.forEach(function (t) {
      const k = tenantMatchKey(buildingName(t.buildingId), t.room);
      if (!byKey[k]) byKey[k] = t;
      const rk = normalizeRoom(t.room).toLowerCase();
      if (!byRoom[rk]) byRoom[rk] = [];
      byRoom[rk].push(t);
    });

    const seen = {};
    const rows = [];
    billImportState.sheets.filter(function (s) { return s.included; }).forEach(function (sh) {
      const aoa = sh.aoa || [];
      const mapping = sh.mapping || [];
      const idxOf = {};
      mapping.forEach(function (f, i) { if (f && idxOf[f] == null) idxOf[f] = i; });
      const defBuilding = String(sh.defaultBuilding || '').trim();
      const defYm = normalizeYm(sh.defaultYm || '');
      for (let r = sh.headerRowIdx + 1; r < aoa.length; r++) {
        const raw = aoa[r];
        if (!raw || raw.every(function (c) { return c === '' || c == null; })) continue;
        if (isRepeatedHeaderRow(raw, sh.headers || [])) continue;
        const get = function (f) { return idxOf[f] != null ? raw[idxOf[f]] : ''; };
        const has = function (f) { return idxOf[f] != null; };

        const rawYmCell = strVal(get('ym'));
        const ym = normalizeYm(get('ym')) || defYm;
        const buildingCell = strVal(get('building'));
        const building = buildingCell || defBuilding;
        const room = normalizeRoom(get('room'));
        const name = strVal(get('name'));

        const rec = {
          rowNo: r + 1,
          ym: ym, rawYm: rawYmCell, ymAuto: !rawYmCell && !!defYm,
          building: building, buildingAuto: !buildingCell && !!defBuilding,
          room: room, name: name,
          sheetLabel: sh.label,
          tenantId: '', tenantName: '', tenantLabel: '', matchNote: '', existed: false,
          items: {}, total: 0, rawTotal: 0, totalFallback: false,
          status: 'unpaid', paid: 0, rawStatus: strVal(get('status')),
          errors: [], warns: [], dupFile: false
        };

        // 1) 항목별 금액 — 셀이 비어 있는지 여부를 기억
        let anyItemCell = false;
        let itemSum = 0;
        BILL_ITEM_KEYS.forEach(function (k) {
          const blank = idxOf[k] == null || isBlankCell(get(k));
          if (!blank) anyItemCell = true;
          const amt = blank ? 0 : toInt(get(k));
          rec.items[k] = amt;
          itemSum += amt;
        });
        const rawTotal = has('total') && !isBlankCell(get('total')) ? toInt(get('total')) : 0;
        rec.rawTotal = rawTotal;

        // 2) 필수값 · 세입자 매칭 (건물명 + 호수)
        if (!ym) rec.errors.push('청구월 누락/형식 오류');
        if (!room) rec.errors.push('호수 누락');
        let tenant = null;
        if (building && room) {
          tenant = byKey[tenantMatchKey(building, room)] || null;
          if (!tenant) rec.errors.push('세입자 미매칭 (' + building + ' ' + room + '호)');
        } else if (!building && room) {
          const cand = byRoom[normalizeRoom(room).toLowerCase()] || [];
          if (cand.length === 1) { tenant = cand[0]; rec.matchNote = '건물명 없이 호수로 매칭'; }
          else if (cand.length > 1) rec.errors.push('건물명 필요 (같은 호수 ' + cand.length + '세대)');
          else rec.errors.push('호수로 세입자 미매칭 (' + room + '호)');
        } else if (!building) rec.errors.push('건물명 누락');
        if (tenant) {
          rec.tenantId = tenant.id;
          rec.tenantName = tenant.name;
          rec.tenantLabel = buildingName(tenant.buildingId) + ' ' + tenant.room + '호';
          if (name && tenant.name && name !== tenant.name) rec.warns.push('세입자명 다름: 파일 "' + name + '" / 등록 "' + tenant.name + '"');
          rec.existed = !!(ym && state.bills[billKey(ym, tenant.id)]);
        }

        // 3) 금액 — 개별 항목이 하나도 없고 총청구액만 있으면 → 기본관리비에 반영
        if (!anyItemCell && rawTotal > 0) {
          rec.items.base = rawTotal;
          itemSum = rawTotal;
          rec.totalFallback = true;
        }
        rec.total = itemSum;
        if (itemSum <= 0) rec.errors.push('금액 없음(항목·총청구액 모두 0)');
        else if (!rec.totalFallback && has('total') && rawTotal > 0 && rawTotal !== itemSum) {
          rec.warns.push('총청구액 ' + won(rawTotal) + '원 ≠ 항목 합계 ' + won(itemSum) + '원(항목 합계 기준 반영)');
        }

        // 4) 납부 상태 · 수납액
        const st = normalizeBillStatus(get('status'));
        if (rec.rawStatus && !st) rec.warns.push('납부상태 "' + rec.rawStatus + '" 인식 불가 → 아래 규칙으로 처리');
        const paidGiven = has('paid') && !isBlankCell(get('paid')) ? toInt(get('paid')) : null;
        if (st === 'paid') {
          rec.status = 'paid'; rec.paid = 0;
        } else if (st === 'partial') {
          if (paidGiven == null || paidGiven <= 0) {
            rec.errors.push('부분납 금액 누락');
          } else if (paidGiven >= itemSum) {
            rec.status = 'paid'; rec.paid = 0;
            rec.warns.push('수납액이 합계 이상 → 완납 처리');
          } else { rec.status = 'partial'; rec.paid = paidGiven; }
        } else {
          if (paidGiven != null && paidGiven > 0) {
            if (paidGiven >= itemSum) { rec.status = 'paid'; rec.paid = 0; }
            else { rec.status = 'partial'; rec.paid = paidGiven; }
            if (st === 'unpaid') rec.warns.push('미납인데 수납액 있음 → ' + (rec.status === 'paid' ? '완납' : '부분납') + ' 처리');
            else rec.warns.push('납부상태 없음 → 수납액 기준 ' + (rec.status === 'paid' ? '완납' : '부분납') + ' 처리');
          } else { rec.status = 'unpaid'; rec.paid = 0; }
        }

        // 5) 파일 내 같은 월·세대 중복 (여러 시트 병합 포함)
        if (rec.tenantId && ym) {
          const k2 = ym + '|' + rec.tenantId;
          if (seen[k2]) rec.dupFile = true;
          seen[k2] = true;
        }
        rows.push(rec);
      }
    });
    return rows;
  }

  function renderBillImportPanel() {
    const panel = document.getElementById('billImportPanel');
    if (!panel) return;
    if (!billImportState) {
      panel.innerHTML = '<div class="import-empty">아직 불러온 파일이 없습니다. 파일을 올리면 <b>모든 시트 자동 인식 → 열(컬럼) 매핑 → 미리보기·검증(월별 건수 · 세입자 매칭) → 일괄 반영</b> 순서로 진행됩니다. 여러 파일을 한 번에 올려도 시트별로 자동 병합됩니다. 표준 양식은 오른쪽 <b>관리비 내역 샘플 엑셀</b>에서 받을 수 있어요.</div>';
      return;
    }
    const sheets = billImportState.sheets || [];
    const includedSheets = sheets.filter(function (s) { return s.included; });
    const sh = activeBillImportSheet();
    const parsed = buildBillImportRows();
    const errRows = parsed.filter(function (r) { return r.errors.length; });
    const dupFileRows = parsed.filter(function (r) { return !r.errors.length && r.dupFile; });
    const importable = parsed.filter(function (r) { return !r.errors.length && !r.dupFile && r.tenantId; });
    const matched = parsed.filter(function (r) { return r.tenantId; }).length;
    const unmatched = errRows.filter(function (r) { return !r.tenantId && /미매칭|건물명 필요/.test(r.errors.join(' ')); }).length;

    const byMonth = {};
    importable.forEach(function (r) { byMonth[r.ym] = (byMonth[r.ym] || 0) + 1; });
    const months = Object.keys(byMonth).sort();
    const mode = billImportState.mode === 'replace' ? 'replace' : 'merge';
    const updCount = importable.filter(function (r) { return r.existed; }).length;
    let existingInMonths = 0;
    Object.keys(state.bills).forEach(function (k) { if (months.indexOf(k.split('|')[0]) >= 0) existingInMonths += 1; });

    const fileNames = billImportState.files || [];
    const fileChip = '' +
      '<div class="file-chip">' +
        '<span class="file-ico">📄</span>' +
        '<div class="file-meta"><b>' + esc(fileNames.length > 2 ? (fileNames.slice(0, 2).join(', ') + ' 외 ' + (fileNames.length - 2) + '개') : fileNames.join(', ')) + '</b><span>' + esc(fileNames.join(' · ')) + '</span></div>' +
        '<button type="button" class="btn sm ghost" data-action="clear-bill-import">다른 파일</button>' +
      '</div>';

    const summary = multiSummaryHtml({ sheets: sheets, files: fileNames, activeId: sh ? sh.id : '', selectAction: 'bill-import-select-sheet', badgeId: 'billImportSummaryBadge' });

    if (!sh) {
      panel.innerHTML = fileChip + summary +
        '<div class="warn-box">인식 가능한 시트가 없습니다. 각 시트의 제외 사유를 확인해 주세요. (빈 시트 · 헤더 행 없음 · 세입자 목록 시트 등)</div>';
      return;
    }

    const aoa = sh.aoa || [];
    const headers = sh.headers || [];
    const mapping = sh.mapping || [];
    const firstDataRow = aoa[sh.headerRowIdx + 1] || [];

    const selectable = includedSheets.length ? includedSheets : sheets;
    const sheetOptions = selectable.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === sh.id ? ' selected' : '') + '>' +
        esc(s.label) + ' · ' + (s.included ? ((s.dataRowCount || 0) + '건') : ('제외: ' + (s.reason || ''))) + '</option>';
    }).join('');

    const mapRows = headers.map(function (h, i) {
      const sample = firstDataRow ? firstDataRow[i] : '';
      const opts = ['<option value="">— 무시(사용 안 함) —</option>'].concat(BILL_FIELD_LIST.map(function (f) {
        return '<option value="' + f.key + '"' + (mapping[i] === f.key ? ' selected' : '') + '>' + f.label + (BILL_REQ_FIELDS[f.key] ? ' (필수)' : '') + '</option>';
      })).join('');
      return '<div class="map-row">' +
        '<div class="map-src"><span class="col-badge">' + colLetter(i) + '</span><div><b>' + esc(h) + '</b><small>예: ' + esc(cellPreview(sample)) + '</small></div></div>' +
        '<span class="map-arrow">→</span>' +
        '<select class="input map-select bill-map-select" data-bmap-col="' + i + '">' + opts + '</select>' +
      '</div>';
    }).join('');

    const mappedFields = {};
    mapping.forEach(function (f, i) { if (f && mappedFields[f] == null) mappedFields[f] = i; });
    const missingReq = ['ym', 'building', 'room'].filter(function (f) {
      if (mappedFields[f] != null) return false;
      if (f === 'ym' && normalizeYm(sh.defaultYm || '')) return false;
      if (f === 'building' && String(sh.defaultBuilding || '').trim()) return false;
      return true;
    });

    const previewRows = parsed.slice(0, 60).map(function (r, i) {
      let tag, trClass = '';
      if (r.errors.length) { tag = '<span class="err-tag">' + esc(r.errors.join(', ')) + '</span>'; trClass = 'err-row'; }
      else if (r.dupFile) { tag = '<span class="dup-tag">파일 내 중복(같은 월·호수) · 건너뜀</span>'; trClass = 'dup-row'; }
      else {
        tag = '<span class="ok-tag">' + (r.existed ? (mode === 'replace' ? '매칭 · 기존 내역 삭제 후 반영' : '매칭 · 기존 내역 갱신') : '매칭 · 신규') + '</span>';
        if (r.matchNote) tag += '<span class="row-note">' + esc(r.matchNote) + '</span>';
        if (r.totalFallback) tag += '<span class="row-note">총청구액 → 기본관리비</span>';
        if (r.warns.length) tag += '<span class="warn-tag">' + esc(r.warns.join(' / ')) + '</span>';
      }
      return '<tr class="' + trClass + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + esc(r.sheetLabel || '-') + '</td>' +
        '<td>' + esc(r.ym || '-') + (r.ymAuto ? '<span class="row-note">시트명 자동</span>' : '') + '</td>' +
        '<td>' + esc(r.building || '-') + (r.buildingAuto ? '<span class="row-note">시트명 자동</span>' : '') + '</td>' +
        '<td>' + esc(r.room || '-') + '</td>' +
        '<td>' + esc(r.tenantName || r.name || '-') + '</td>' +
        BILL_ITEM_KEYS.map(function (k) { return '<td class="num">' + (r.items[k] ? won(r.items[k]) : '-') + '</td>'; }).join('') +
        '<td class="num"><b>' + (r.total ? won(r.total) : '-') + '</b></td>' +
        '<td>' + esc(STATUS_LABEL[r.status] || r.status) + (r.status === 'partial' ? ' (' + won(r.paid) + ')' : '') + '</td>' +
        '<td class="verify-cell">' + tag + '</td>' +
      '</tr>';
    }).join('');

    const monthChips = months.length
      ? months.map(function (m) { return '<span class="month-chip"><b>' + esc(m) + '</b> ' + byMonth[m] + '건</span>'; }).join('')
      : '<span class="small muted">반영 가능한 월이 없습니다.</span>';

    const modeNote = mode === 'merge'
      ? (updCount ? '같은 청구월·호수에 이미 내역이 있는 ' + updCount + '건은 가져온 값으로 갱신됩니다.' : '아직 없는 내역으로 새로 추가됩니다.') +
        (state.bills && months.length && existingInMonths ? ' (기존 ' + existingInMonths + '건 중 겹치는 ' + updCount + '건 갱신)' : '')
      : (months.length ? months.join(', ') + ' 의 기존 청구 내역 ' + existingInMonths + '건을 지우고 파일 내용으로 교체합니다.' : '덮어쓸 월이 없습니다.');

    panel.innerHTML = '' +
      fileChip +
      summary +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">1</span><h4>시트 선택</h4>' +
          '<span class="small muted">인식 시트 ' + includedSheets.length + '개 / 전체 ' + sheets.length + '개 · 시트 이름이 건물명(해오름빌)이거나 월(2026-11)이면 기본값으로 자동 연결합니다</span></div>' +
        '<select id="billImportSheet" class="input">' + sheetOptions + '</select>' +
      '</div>' +
      (sh.included ? ('' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">2</span><h4>열(컬럼) 매핑</h4>' +
          '<span class="small muted">' + esc(sh.label) + ' · 헤더 ' + (sh.headerRowIdx + 1) + '행 · ' + headers.length + '개 열</span></div>' +
        '<div class="map-list">' + mapRows + '</div>' +
        '<div class="default-map-row">' +
          '<label for="billImportDefaultBuilding"><b>건물명 기본값 (스마트 보정)</b><span>건물명 칸이 비었거나 열이 없을 때 적용합니다. 시트 이름이 건물명 형태면 자동으로 넣어 두었습니다.</span></label>' +
          '<input id="billImportDefaultBuilding" class="input" type="text" value="' + esc(sh.defaultBuilding || '') + '" placeholder="예: 해오름빌">' +
        '</div>' +
        '<div class="default-map-row">' +
          '<label for="billImportDefaultYm"><b>청구월 기본값 (스마트 보정)</b><span>청구월 칸이 비었거나 열이 없을 때 적용합니다. 시트 이름이 <b>2026-11</b> 같은 월 표기면 자동으로 넣어 두었습니다.</span></label>' +
          '<input id="billImportDefaultYm" class="input" type="text" value="' + esc(sh.defaultYm || '') + '" placeholder="예: 2026-11">' +
        '</div>' +
        '<p class="small muted" style="margin-top:8px">💡 개별 항목(기본관리비·수도·…)이 비어 있고 <b>총청구액(합계)</b>만 있으면 그 총액을 <b>기본관리비</b>로 반영합니다. 청구월은 <code>2026-11</code>·<code>2026.11</code>·<code>202611</code> 모두 인식합니다.</p>' +
        (missingReq.length ? '<div class="warn-box">필수 항목이 매핑되지 않았습니다: ' + missingReq.map(function (f) { return BILL_FIELD_LABEL[f]; }).join(', ') + '</div>' : '') +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">3</span><h4>미리보기 · 검증</h4>' +
          '<span class="small muted">전체 시트 병합 · 반영 가능 <b>' + importable.length + '건</b>' +
          (unmatched ? ' · 미매칭 ' + unmatched + '건' : '') +
          (errRows.length ? ' · 오류 ' + errRows.length + '건' : '') +
          (dupFileRows.length ? ' · 파일 내 중복 ' + dupFileRows.length + '건' : '') + '</span></div>' +
        '<div class="month-chips"><span class="month-chip-label">월별 건수</span>' + monthChips + '<span class="month-chip alt">세입자 매칭 ' + matched + '건</span></div>' +
        '<div class="table-wrap preview-wrap"><table class="data-table preview-table bill-preview-table">' +
          '<thead><tr><th>#</th><th>출처 (파일 › 시트)</th><th>청구월</th><th>건물명</th><th>호수</th><th>세입자</th>' +
          BILL_ITEM_KEYS.map(function (k) { return '<th class="num">' + esc(BILL_FIELD_LABEL[k]) + '</th>'; }).join('') +
          '<th class="num">합계</th><th>납부상태</th><th>검증 · 매칭</th></tr></thead>' +
          '<tbody>' + (previewRows || '<tr><td colspan="16" class="muted" style="text-align:center;padding:18px">표시할 행이 없습니다.</td></tr>') + '</tbody>' +
        '</table></div>' +
        (parsed.length > 60 ? '<p class="small muted" style="margin-top:6px">상위 60건만 표시합니다. (전체 ' + parsed.length + '건)</p>' : '') +
      '</div>' +
      '<div class="import-step">' +
        '<div class="step-head"><span class="step-no">4</span><h4>반영 방식</h4></div>' +
        '<div class="mode-row">' +
          '<label class="mode-card ' + (mode === 'merge' ? 'active' : '') + '">' +
            '<b><input type="radio" name="billImportMode" value="merge"' + (mode === 'merge' ? ' checked' : '') + '> 기존 내역에 추가 · 병합</b>' +
            '<span>다른 달의 기존 청구 내역은 그대로 두고 가져온 내역을 더합니다. 같은 청구월·호수에 내역이 이미 있으면 가져온 값으로 바꿉니다.</span>' +
          '</label>' +
          '<label class="mode-card ' + (mode === 'replace' ? 'active' : '') + '">' +
            '<b><input type="radio" name="billImportMode" value="replace"' + (mode === 'replace' ? ' checked' : '') + '> 해당 월 덮어쓰기</b>' +
            '<span>파일에 있는 청구월(' + esc(months.length ? months.join(', ') : '2026-11') + ')의 기존 청구 내역을 모두 지우고 파일 내용으로 교체합니다.</span>' +
          '</label>' +
        '</div>' +
        '<div class="import-actions">' +
          '<span class="small muted">' + esc(modeNote) + '</span>' +
          '<button type="button" class="btn primary lg" data-action="do-bill-import"' + (importable.length === 0 ? ' disabled' : '') + '>✅ ' + importable.length + '건 관리비 내역 반영하기</button>' +
        '</div>' +
      '</div>') : ('<div class="warn-box">선택한 시트는 제외되었습니다: ' + esc(sh.reason || '사용 안 함') + '</div>'));
  }

  function performBillImport() {
    if (!billImportState) return;
    const mode = billImportState.mode === 'replace' ? 'replace' : 'merge';
    const parsed = buildBillImportRows();
    const list = parsed.filter(function (r) { return !r.errors.length && !r.dupFile && r.tenantId; });
    if (!list.length) { showToast('반영할 수 있는 행이 없습니다. 매핑과 파일 내용을 확인해 주세요.', 'error'); return; }
    const months = [];
    list.forEach(function (r) { if (months.indexOf(r.ym) < 0) months.push(r.ym); });
    months.sort();
    const skippedErr = parsed.filter(function (r) { return r.errors.length; }).length;
    const skippedDup = parsed.filter(function (r) { return !r.errors.length && r.dupFile; }).length;
    let existingInMonths = 0;
    Object.keys(state.bills).forEach(function (k) { if (months.indexOf(k.split('|')[0]) >= 0) existingInMonths += 1; });

    const doIt = function () {
      let removed = 0, added = 0, updated = 0;
      if (mode === 'replace') {
        Object.keys(state.bills).forEach(function (k) { if (months.indexOf(k.split('|')[0]) >= 0) { delete state.bills[k]; removed += 1; } });
        Object.keys(state.allocations).forEach(function (k) { if (months.indexOf(k.split('|')[0]) >= 0) delete state.allocations[k]; });
      }
      list.forEach(function (r) {
        const k = billKey(r.ym, r.tenantId);
        const existed = !!state.bills[k];
        const items = {};
        ITEMS.forEach(function (it) { items[it.key] = Math.max(0, Math.round(Number(r.items[it.key]) || 0)); });
        state.bills[k] = { items: items, status: r.status, paid: r.status === 'partial' ? Math.min(r.total, Math.max(0, r.paid)) : 0 };
        if (existed) updated += 1; else added += 1;
      });
      let billed = 0, paidSum = 0;
      list.forEach(function (r) { billed += r.total; paidSum += (r.status === 'paid' ? r.total : r.status === 'partial' ? r.paid : 0); });
      const rate = billed > 0 ? Math.round((paidSum / billed) * 1000) / 10 : 0;
      ui.billYm = months[months.length - 1];
      ui.billBuilding = 'all';
      save();
      billImportState = null;
      ui.tab = 'billing';
      render();
      showToast(months.join(' · ') + ' 관리비 내역 ' + (added + updated) + '건 반영 완료 (신규 ' + added + (updated ? ' · 갱신 ' + updated : '') + (removed ? ' · 삭제 ' + removed : '') + (skippedDup ? ' · 중복 ' + skippedDup + '건 건너뜀' : '') + (skippedErr ? ' · 오류 ' + skippedErr + '건 제외' : '') + ') · 수납률 ' + rate + '%', 'success');
    };

    if (mode === 'replace' && existingInMonths > 0) {
      confirmModal({
        title: '해당 월 덮어쓰기',
        message: '<b>' + months.join(', ') + '</b>의 기존 청구 내역 <b>' + existingInMonths + '건</b>을 모두 삭제하고, 가져온 <b>' + list.length + '건</b>으로 교체합니다.<br>이 작업은 되돌릴 수 없습니다. (JSON 백업을 먼저 받아 두면 안전합니다)',
        okText: '덮어쓰기', danger: true
      }).then(function (ok) { if (ok) doIt(); });
    } else {
      doIt();
    }
  }

  function downloadBillTemplate() {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const head = ['청구월', '건물명', '호수', '세입자명'].concat(ITEMS.map(function (i) { return i.label; })).concat(['합계', '납부상태', '납부액']);
    const rows = [head];
    SAMPLE_BILL_IMPORT_ROWS.forEach(function (r) {
      const itemVals = r.slice(4, 11);
      const total = itemVals.reduce(function (s, v) { return s + v; }, 0);
      const st = r[11];
      const paidVal = st === '완납' ? total : st === '부분납' ? r[12] : 0;
      rows.push([r[0], r[1], r[2], r[3]].concat(itemVals).concat([total, st, paidVal]));
    });
    const ws = window.XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 9 }, { wch: 14 }, { wch: 7 }, { wch: 12 }].concat(ITEMS.map(function () { return { wch: 11 }; })).concat([{ wch: 11 }, { wch: 9 }, { wch: 11 }]);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '관리비 청구내역');
    const guide = [
      ['빌라매니저 — 관리비·수납 내역 엑셀 이관 표준 양식 작성 안내'],
      ['1. 첫 번째 행은 헤더(열 이름)로 두세요. 헤더 이름이 같으면 자동으로 매핑됩니다.'],
      ['2. 필수 열: 청구월, 건물명, 호수 (건물명+호수로 기존 세입자와 매칭합니다)'],
      ['3. 청구월은 2026-11 / 2026.11 / 2026년 11월 / 202611 형식 모두 인식합니다.'],
      ['4. 선택 열: 세입자명(참고), 기본관리비, 수도, 전기, 인터넷, 주차, 청소, 기타, 합계(총청구액), 납부상태, 납부액'],
      ['5. 개별 항목이 비어 있고 합계(총청구액)만 있으면 그 총액을 기본관리비로 반영합니다.'],
      ['6. 납부상태는 완납 / 미납 / 부분납 중 하나로 적어 주세요. 부분납이면 납부액에 실제 받은 금액을 적습니다.'],
      ['7. 완납은 납부액을 비워도 되고, 미납은 납부액 0으로 처리됩니다. 비워 두면 납부액 기준으로 자동 판단합니다.'],
      ['8. 이 샘플에는 가상 샘플 데이터(해오름빌 8세대 · 다온빌리지 6세대)의 2026-10 · 2026-11 내역이 들어 있습니다.'],
      ['9. 표에 있는 금액·이름·건물은 모두 가상의 예시 값입니다.']
    ];
    const ws2 = window.XLSX.utils.aoa_to_sheet(guide);
    ws2['!cols'] = [{ wch: 100 }];
    window.XLSX.utils.book_append_sheet(wb, ws2, '작성 안내');
    window.XLSX.writeFile(wb, '빌라매니저_관리비_내역_샘플.xlsx');
    showToast('관리비 내역 샘플 엑셀을 다운로드했습니다. (2026-10 · 2026-11 각 14세대)', 'success');
  }

  function exportDataXlsx() {
    if (!window.XLSX) { showToast('엑셀 모듈을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error'); return; }
    const wb = window.XLSX.utils.book_new();

    const tHead = ['건물명', '건물 주소', '호수', '세입자명', '연락처', '보증금', '월세', '기본관리비', '계약시작일', '계약종료일', '상태', '메모'];
    const tRows = [tHead].concat(sortedTenants(state.tenants).map(function (t) {
      return [buildingName(t.buildingId), buildingAddress(t.buildingId), t.room, t.name, t.phone || '', Number(t.deposit) || 0, Number(t.rent) || 0, Number(t.baseFee) || 0, t.leaseStart || '', t.leaseEnd || '', t.status || '입주', t.memo || ''];
    }));
    const ws1 = window.XLSX.utils.aoa_to_sheet(tRows);
    ws1['!cols'] = [{ wch: 14 }, { wch: 24 }, { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 8 }, { wch: 24 }];
    window.XLSX.utils.book_append_sheet(wb, ws1, '세입자 목록');

    const bHead = ['청구월', '건물명', '호수', '세입자명', '수도사용량(㎥)', '전기사용량(kWh)'].concat(ITEMS.map(function (i) { return i.label; })).concat(['합계', '납부상태', '납부액']);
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
      const wu = usageVal(b && b.waterUsage), eu = usageVal(b && b.elecUsage);
      bRows.push([p[0], buildingName(t.buildingId), t.room, t.name, wu == null ? '' : wu, eu == null ? '' : eu]
        .concat(ITEMS.map(function (it) { return Math.max(0, Number(b.items[it.key]) || 0); }))
        .concat([billTotal(b), STATUS_LABEL[b.status] || b.status, billPaidAmount(b)]));
    });
    const ws2 = window.XLSX.utils.aoa_to_sheet(bRows);
    ws2['!cols'] = [{ wch: 9 }, { wch: 14 }, { wch: 7 }, { wch: 12 }, { wch: 14 }, { wch: 15 }].concat(ITEMS.map(function () { return { wch: 11 }; })).concat([{ wch: 11 }, { wch: 9 }, { wch: 11 }]);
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
      if (isCloud()) cloudReassignIds(state);
      cloudAttachMeta();
      save();
      ui.tenantBuilding = 'all'; ui.tenantSearch = ''; ui.tenantSelected = {};
      ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
      render();
      showToast('백업을 복원했습니다. (세입자 ' + state.tenants.length + '명)', 'success');
    } catch (err) {
      console.error(err);
      showToast('복원 실패: ' + (err && err.message ? err.message : '파일을 읽을 수 없습니다.'), 'error');
    }
  }

  /* ============================================================
     11-B. 영수증 · 종이고지서 OCR 자동 수납 인식
     ============================================================ */
  let ocrState = null;
  let ocrWorkerPromise = null;
  let ocrTesseractLoading = null;

  function ensureTesseractLoaded() {
    if (window.Tesseract) return Promise.resolve();
    if (!ocrTesseractLoading) {
      ocrTesseractLoading = loadScript('vendor/tesseract/tesseract.min.js').catch(function (err) {
        ocrTesseractLoading = null;
        throw err;
      });
    }
    return ocrTesseractLoading;
  }

  function ensureOcrWorker() {
    if (ocrWorkerPromise) return ocrWorkerPromise;
    const base = new URL('vendor/tesseract/', location.href).href;
    ocrWorkerPromise = ensureTesseractLoaded().then(function () {
      return window.Tesseract.createWorker('kor+eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core',
        langPath: base + 'lang',
        gzip: true,
        workerBlobURL: false,
        logger: function (m) { if (ocrState && ocrState.busy) updateOcrProgress(m); },
        errorHandler: function (e) { console.warn('OCR worker error', e); }
      });
    }).catch(function (err) {
      ocrWorkerPromise = null;
      throw err;
    });
    return ocrWorkerPromise;
  }

  function ocrStatusKr(status) {
    const map = {
      'loading tesseract core': 'OCR 엔진(코어) 불러오는 중',
      'initializing tesseract': 'OCR 엔진 초기화 중',
      'loading language traineddata': '한국어·영어 인식 데이터 불러오는 중',
      'initializing api': '인식 준비 중',
      'recognizing text': '글자 읽는 중'
    };
    return map[status] || String(status || '준비 중');
  }

  function updateOcrProgress(m) {
    if (!m) return;
    const pct = Math.max(0, Math.min(100, Math.round((Number(m.progress) || 0) * 100)));
    const bar = document.getElementById('ocrProgressBar');
    const txt = document.getElementById('ocrProgressText');
    if (bar) bar.style.width = pct + '%';
    if (txt) txt.textContent = ocrStatusKr(m.status) + ' · ' + pct + '%';
  }

  function parseReceiptText(text) {
    const raw = String(text || '');
    const out = { room: '', amount: 0, name: '', date: '', amounts: [] };

    // 1) 날짜 (YYYY-MM-DD / YYYY.MM.DD / YYYY년 MM월 DD일)
    let m = /(20\d{2})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})\s*일?/.exec(raw);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) out.date = y + '-' + pad2(mo) + '-' + pad2(d);
    }

    // 2) 호수 — '101호' / '(101호)' / '101 호'
    m = /(\d{2,4})\s*호/.exec(raw);
    if (m) out.room = String(+m[1]);

    // 3) 금액 — '원'이 붙은 숫자 후보
    const amtRe = /(\d[\d,.\s]{1,12}?)\s*원/g;
    let mm;
    while ((mm = amtRe.exec(raw)) !== null) {
      const v = Number(mm[1].replace(/\D/g, ''));
      if (v >= 100 && v <= 100000000) out.amounts.push(v);
    }
    // '금액' 키워드가 있는 줄의 숫자를 우선 사용
    const lines = raw.split(/\r?\n/).map(function (s) { return s.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    let byKey = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('금액') >= 0) {
        const a = /(\d[\d,.]{2,})/.exec(lines[i]);
        if (a) { const v = Number(a[1].replace(/\D/g, '')); if (v >= 100) { byKey = v; break; } }
        if (!a && lines[i + 1]) {
          const b = /(\d[\d,.]{2,})/.exec(lines[i + 1]);
          if (b) { const v2 = Number(b[1].replace(/\D/g, '')); if (v2 >= 100) { byKey = v2; break; } }
        }
      }
    }
    if (byKey > 0) out.amount = byKey;
    else if (out.amounts.length) out.amount = out.amounts.slice().sort(function (a, b) { return b - a; })[0];

    // 4) 입금자명 / 세입자명 — 등록된 세입자 이름이 원문에 보이면 우선 채택
    let name = '';
    const hitRoomTenant = out.room ? state.tenants.find(function (t) { return t.name && raw.indexOf(t.name) >= 0 && normalizeRoom(t.room) === out.room; }) : null;
    if (hitRoomTenant) name = hitRoomTenant.name;
    if (!name) {
      const found = state.tenants.find(function (t) { return t.name && raw.indexOf(t.name) >= 0; });
      if (found) name = found.name;
    }
    if (!name) {
      for (let i = 0; i < lines.length; i++) {
        const mm2 = /(?:입금자명|입금자|보내는\s*분|송금인|입금인|성명)\s*[:：]?\s*([가-힣]{2,6})/.exec(lines[i]);
        if (mm2 && !/은행|주택|관리|예금주|받는/.test(mm2[1])) { name = mm2[1]; break; }
      }
    }
    out.name = name;
    return out;
  }

  function ocrCandidates(month, parsed) {
    const room = String(parsed.room || '').replace(/[^\dA-Za-z]/g, '');
    const name = String(parsed.name || '').replace(/\s+/g, '');
    const amount = Number(parsed.amount) || 0;
    const out = [];
    state.tenants.forEach(function (t) {
      const bill = state.bills[billKey(month, t.id)] || null;
      if (t.status === '퇴실' && !bill) return;
      let score = 0; const why = [];
      const troom = String(t.room).replace(/\s+/g, '');
      if (room && troom === room) { score += 60; why.push('호수 일치'); }
      if (name && t.name && (t.name === name || name.indexOf(t.name) >= 0)) { score += 50; why.push('입금자명 일치'); }
      if (bill) {
        const tot = billTotal(bill), pd = billPaidAmount(bill), outd = Math.max(0, tot - pd);
        if (amount > 0) {
          if (outd > 0 && amount === outd) { score += 30; why.push('미납액 일치'); }
          else if (amount === tot) { score += 25; why.push('청구금액 일치'); }
        }
      }
      if (score > 0) out.push({ tid: t.id, bill: bill, score: score, why: why });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  function ocrPickTenant() {
    const cands = ocrCandidates(ocrState.month, ocrState.parsed);
    ocrState.tenantId = (cands.length && cands[0].score >= 50) ? cands[0].tid : '';
    ocrState.userPicked = false;
  }

  function pickOcrDemoTarget(month) {
    const rows = billingRows(month, 'all').filter(function (r) { return billTotal(r.bill) > 0; });
    if (!rows.length) return null;
    const pick = rows.find(function (r) { return r.bill.status === 'unpaid'; })
      || rows.find(function (r) { return r.bill.status === 'partial'; })
      || rows[0];
    const tot = billTotal(pick.bill), paid = billPaidAmount(pick.bill);
    const outd = Math.max(0, tot - paid);
    return { tenant: pick.tenant, bill: pick.bill, amount: outd > 0 ? outd : tot, outstanding: outd, total: tot, status: pick.bill.status };
  }

  function drawSampleReceiptCanvas(month) {
    const target = pickOcrDemoTarget(month);
    if (!target) return { error: '이 달에 청구 내역이 없습니다. 먼저 청구서를 만들거나 관리비 엔진을 이관해 주세요.' };
    const t = target.tenant;
    const s = state.settings;
    const canvas = document.createElement('canvas');
    const W = 1000, H = 860;
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext('2d');
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#16305c'; c.lineWidth = 5; c.strokeRect(26, 26, W - 52, H - 52);
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillStyle = '#0b1f3f';
    c.font = 'bold 46px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
    c.fillText((s.bankName || '가상은행') + ' 무통장 입금 영수증', 64, 62);
    c.fillStyle = '#2563eb'; c.fillRect(64, 128, W - 128, 4);
    const dd = String(target.amount);
    const rows = [
      ['입금일자', month + '-28 14:32', false],
      ['입금금액', won(target.amount) + ' 원', true],
      ['입금자명', t.name + ' (' + t.room + '호)', false],
      ['보내는분', t.name, false],
      ['받는분', s.companyName || '(주)한빛주택관리', false],
      ['입금계좌', (s.bankName || '') + ' ' + (s.accountNo || ''), false],
      ['거래번호', '2026' + pad2(+month.slice(5, 7) || 11) + '28-008821', false]
    ];
    let y = 166;
    rows.forEach(function (r) {
      c.fillStyle = '#44506a';
      c.font = 'bold 32px "Malgun Gothic",sans-serif';
      c.fillText(r[0], 70, r[2] ? y + 8 : y + 4);
      c.fillStyle = '#0b1f3f';
      c.font = r[2] ? 'bold 48px "Malgun Gothic",sans-serif' : 'bold 34px "Malgun Gothic",sans-serif';
      c.fillText(r[1], 330, r[2] ? y - 4 : y);
      y += r[2] ? 92 : 66;
    });
    c.fillStyle = '#0f8a5f';
    c.font = 'bold 32px "Malgun Gothic",sans-serif';
    c.fillText('위 금액을 정상적으로 입금하였습니다.', 70, H - 104);
    c.strokeStyle = '#c92a2a'; c.lineWidth = 5;
    c.beginPath(); c.arc(W - 150, H - 112, 60, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#c92a2a'; c.font = 'bold 30px "Malgun Gothic",sans-serif'; c.textAlign = 'center';
    c.fillText('입금', W - 150, H - 148);
    c.fillText('완료', W - 150, H - 110);
    c.textAlign = 'left';
    return { canvas: canvas, target: target, note: '가상의 샘플 은행 입금 영수증으로 시연합니다. (' + buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' · ' + won(target.amount) + '원)' };
  }

  function drawSamplePaperBillCanvas(month) {
    const target = pickOcrDemoTarget(month);
    if (!target) return { error: '이 달에 청구 내역이 없습니다.' };
    const t = target.tenant;
    const s = state.settings;
    const canvas = document.createElement('canvas');
    const W = 1000, H = 860;
    canvas.width = W; canvas.height = H;
    const c = canvas.getContext('2d');
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#16305c'; c.lineWidth = 5; c.strokeRect(26, 26, W - 52, H - 52);
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillStyle = '#0b1f3f';
    c.font = 'bold 46px "Malgun Gothic",sans-serif';
    c.fillText('관리비 납부 고지서', 64, 58);
    c.fillStyle = '#667085';
    c.font = 'bold 30px "Malgun Gothic",sans-serif';
    c.fillText(s.companyName || '(주)한빛주택관리', 64, 118);
    c.fillStyle = '#2563eb'; c.fillRect(64, 162, W - 128, 4);
    const rows = [
      ['청구월', ymLabel(month), false],
      ['호실', buildingName(t.buildingId) + ' ' + t.room + '호', false],
      ['성명', t.name, false],
      ['납부하실 금액', won(target.total) + ' 원', true],
      ['납부기한', month + '-30', false],
      ['입금계좌', (s.bankName || '') + ' ' + (s.accountNo || ''), false],
      ['예금주', s.accountHolder || '', false]
    ];
    let y = 190;
    rows.forEach(function (r) {
      c.fillStyle = '#44506a';
      c.font = 'bold 32px "Malgun Gothic",sans-serif';
      c.fillText(r[0], 70, r[2] ? y + 8 : y + 4);
      c.fillStyle = r[2] ? '#c92a2a' : '#0b1f3f';
      c.font = r[2] ? 'bold 52px "Malgun Gothic",sans-serif' : 'bold 34px "Malgun Gothic",sans-serif';
      c.fillText(r[1], 350, r[2] ? y - 6 : y);
      y += r[2] ? 100 : 66;
    });
    c.fillStyle = '#667085'; c.font = 'bold 28px "Malgun Gothic",sans-serif';
    c.fillText('※ 입금자명은 호수+이름으로 적어 주세요.', 70, H - 96);
    return { canvas: canvas, target: target, note: '가상의 샘플 종이고지서로 시연합니다. (' + buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' · 청구금액 ' + won(target.total) + '원)' };
  }

  function fileToCanvas(file) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = function () {
        try {
          const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          let scale = 1;
          if (w > 1400) scale = 1400 / w;
          else if (w < 600) scale = Math.min(2, 1200 / w);
          const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
          const cv = document.createElement('canvas');
          cv.width = cw; cv.height = ch;
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          URL.revokeObjectURL(url);
          resolve(cv);
        } catch (err) { URL.revokeObjectURL(url); reject(err); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('이미지를 읽지 못했습니다.')); };
      img.src = url;
    });
  }

  async function runOcrCanvas(wrap, canvas, sampleNote) {
    if (!ocrState || ocrState.busy) return;
    ocrState.busy = true;
    ocrState.err = '';
    ocrState.text = '';
    ocrState.sampleNote = sampleNote || '';
    try { ocrState.imgUrl = canvas.toDataURL('image/png'); } catch (e) { ocrState.imgUrl = ''; }
    renderOcr(wrap);
    try {
      const worker = await ensureOcrWorker();
      const res = await worker.recognize(canvas);
      ocrState.text = (res && res.data && res.data.text) ? res.data.text : '';
      ocrState.parsed = parseReceiptText(ocrState.text);
      ocrPickTenant();
    } catch (err) {
      console.warn('OCR 실패', err);
      ocrState.err = 'OCR 인식에 실패했습니다. (' + (err && err.message ? err.message : err) + ') 아래 칸에 호수와 금액을 직접 입력해도 매칭·처리할 수 있습니다.';
      ocrState.parsed = { room: '', amount: 0, name: '', date: '' };
      ocrState.tenantId = '';
    } finally {
      ocrState.busy = false;
      if (document.body.contains(wrap)) renderOcr(wrap);
    }
  }

  async function handleOcrImageFile(wrap, file) {
    if (!/^image\//i.test(file.type || '')) { showToast('이미지 파일(png · jpg · webp · bmp)만 올릴 수 있습니다.', 'error'); return; }
    try {
      const canvas = await fileToCanvas(file);
      await runOcrCanvas(wrap, canvas, '업로드한 이미지: ' + (file.name || ''));
    } catch (err) {
      console.warn(err);
      showToast('이미지를 읽지 못했습니다: ' + (err && err.message ? err.message : err), 'error');
    }
  }

  function bindOcrEvents(wrap) {
    wrap.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-ocr]');
      if (!btn || btn.disabled || !ocrState) return;
      const act = btn.dataset.ocr;
      if (act === 'sample-receipt' || act === 'sample-bill') {
        if (ocrState.busy) { showToast('OCR 인식 중입니다. 잠시만 기다려 주세요.'); return; }
        const r = act === 'sample-receipt' ? drawSampleReceiptCanvas(ocrState.month) : drawSamplePaperBillCanvas(ocrState.month);
        if (r.error) { showToast(r.error, 'error'); return; }
        ocrState.parsed = { room: '', amount: 0, name: '', date: '' };
        ocrState.tenantId = '';
        runOcrCanvas(wrap, r.canvas, r.note);
      } else if (act.indexOf('act-') === 0) {
        applyOcrAction(wrap, act);
      }
    });
    wrap.addEventListener('change', function (e) {
      const el = e.target;
      if (!ocrState) return;
      if (el.id === 'ocrMonth') { ocrState.month = el.value || currentYm(); ocrPickTenant(); renderOcr(wrap); return; }
      if (el.id === 'ocrRoom') { ocrState.parsed.room = String(el.value || '').replace(/\D/g, '').slice(0, 5); ocrPickTenant(); renderOcr(wrap); return; }
      if (el.id === 'ocrAmount') { ocrState.parsed.amount = Math.max(0, Math.round(Number(String(el.value || '').replace(/[^\d]/g, '')) || 0)); ocrPickTenant(); renderOcr(wrap); return; }
      if (el.id === 'ocrName') { ocrState.parsed.name = el.value.trim(); ocrPickTenant(); renderOcr(wrap); return; }
      if (el.id === 'ocrDate') { ocrState.parsed.date = el.value.trim(); return; }
      if (el.id === 'ocrTenant') { ocrState.tenantId = el.value; ocrState.userPicked = true; renderOcr(wrap); return; }
      if (el.id === 'ocrFile') {
        const f = el.files && el.files[0];
        el.value = '';
        if (f) handleOcrImageFile(wrap, f);
      }
    });
    wrap.addEventListener('dragover', function (e) {
      if (e.target.closest && e.target.closest('#ocrDrop')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    });
    wrap.addEventListener('drop', function (e) {
      const dz = e.target.closest && e.target.closest('#ocrDrop');
      if (!dz || !ocrState) return;
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleOcrImageFile(wrap, f);
    });
  }

  function applyOcrAction(wrap, act) {
    const t = state.tenants.find(function (x) { return x.id === ocrState.tenantId; });
    if (!t) { showToast('반영할 세대를 먼저 선택해 주세요.', 'error'); return; }
    const month = ocrState.month;
    const amount = Math.max(0, Math.round(Number(ocrState.parsed.amount) || 0));
    const k = billKey(month, t.id);
    let bill = state.bills[k] || null;
    const label = buildingName(t.buildingId) + ' ' + t.room + '호 ' + t.name + ' · ' + ymLabel(month);
    const done = function (msg, type) {
      save();
      ui.tab = 'billing';
      ui.billYm = month;
      ui.billBuilding = 'all';
      closeModal(wrap);
      render();
      showToast(msg, type || 'success');
    };

    if (act === 'act-paid') {
      if (!bill) { state.bills[k] = makeDefaultBill(t, month); bill = state.bills[k]; }
      bill.status = 'paid'; bill.paid = 0;
      done('✅ ' + label + ' 완납 처리 완료');
      return;
    }
    if (act === 'act-partial') {
      if (amount <= 0) { showToast('입금 금액을 먼저 입력해 주세요.', 'error'); return; }
      if (!bill) { state.bills[k] = makeDefaultBill(t, month); bill = state.bills[k]; }
      const tot = billTotal(bill);
      const cur = billPaidAmount(bill);
      const newPaid = Math.min(tot, cur + amount);
      if (newPaid >= tot) { bill.status = 'paid'; bill.paid = 0; done('✅ ' + label + ' · 입금 ' + won(amount) + '원 반영 → 완납 처리 완료'); }
      else { bill.status = 'partial'; bill.paid = newPaid; done('💸 ' + label + ' · 부분납 ' + won(newPaid) + '원 반영 (' + won(tot) + '원 중)'); }
      return;
    }
    if (act === 'act-add-other') {
      if (amount <= 0) { showToast('추가할 금액을 먼저 입력해 주세요.', 'error'); return; }
      if (!bill) { state.bills[k] = makeDefaultBill(t, month); bill = state.bills[k]; }
      bill.items.other = Math.max(0, Number(bill.items.other) || 0) + amount;
      if (bill.status === 'partial') bill.paid = Math.min(Number(bill.paid) || 0, billTotal(bill));
      save();
      showToast('➕ 기타 항목에 ' + won(amount) + '원을 추가했습니다. (' + label + ')', 'success');
      ocrPickTenant();
      if (document.body.contains(wrap)) renderOcr(wrap);
      return;
    }
    if (act === 'act-create') {
      if (amount <= 0) { showToast('반영할 금액을 먼저 입력해 주세요.', 'error'); return; }
      const items = {};
      ITEMS.forEach(function (it) { items[it.key] = 0; });
      items.other = amount;
      state.bills[k] = { items: items, status: 'paid', paid: 0 };
      done('➕ ' + label + ' · 미등록 금액 ' + won(amount) + '원을 기타 항목 청구로 등록하고 완납 처리했습니다.');
      return;
    }
  }

  function renderOcr(wrap) {
    const root = wrap.querySelector('#ocrRoot');
    if (!root || !ocrState) return;
    const month = ocrState.month;
    const monthSet = {};
    Object.keys(state.bills).forEach(function (k) { monthSet[k.split('|')[0]] = true; });
    monthSet[month] = true;
    monthSet[currentYm()] = true;
    const months = Object.keys(monthSet).sort().reverse();
    const monthOpts = months.map(function (m) {
      return '<option value="' + esc(m) + '"' + (m === month ? ' selected' : '') + '>' + esc(ymLabel(m)) + ' (' + esc(m) + ')</option>';
    }).join('');

    const p = ocrState.parsed || { room: '', amount: 0, name: '', date: '' };
    const amount = Math.max(0, Math.round(Number(p.amount) || 0));
    const cands = ocrCandidates(month, p);
    let tenant = null;
    if (ocrState.tenantId) tenant = state.tenants.find(function (t) { return t.id === ocrState.tenantId; }) || null;
    if (!tenant) ocrState.tenantId = '';

    const rows = billingRows(month, 'all');
    const candIds = cands.map(function (c) { return c.tid; });
    const optList = ['<option value="">— 반영할 세대를 선택하세요 —</option>'];
    cands.forEach(function (c) {
      const t = state.tenants.find(function (x) { return x.id === c.tid; });
      if (!t) return;
      const why = c.why.length ? ' · ' + c.why.join(', ') : '';
      optList.push('<option value="' + t.id + '"' + (t.id === ocrState.tenantId ? ' selected' : '') + '>⭐ ' + esc(buildingName(t.buildingId) + ' ' + t.room + '호 · ' + t.name) + esc(why) + '</option>');
    });
    rows.forEach(function (r) {
      if (candIds.indexOf(r.tenant.id) >= 0) return;
      const t = r.tenant;
      optList.push('<option value="' + t.id + '"' + (t.id === ocrState.tenantId ? ' selected' : '') + '> ' + esc(buildingName(t.buildingId) + ' ' + t.room + '호 · ' + t.name) + '</option>');
    });

    let infoHtml = '';
    let actionHtml = '';
    if (!tenant) {
      infoHtml = '<div class="ocr-no-match">' + (cands.length ? '자동 매칭 후보가 여러 개입니다. 위 선택 상자에서 세대를 골라 주세요.' : (ocrState.text ? '일치하는 세대를 찾지 못했습니다. 호수·입금자명을 고치거나 위에서 직접 선택하세요.' : '영수증을 올리거나 샘플로 시연하면 호수·금액·입금자명을 자동으로 읽어 매칭합니다.')) + '</div>';
    } else {
      const bill = state.bills[billKey(month, tenant.id)] || null;
      infoHtml = '<div class="ocr-match-card"><div class="ocr-match-top"><b>' + esc(buildingName(tenant.buildingId) + ' ' + tenant.room + '호') + '</b><span>' + esc(tenant.name) + ' 님</span></div>';
      if (bill) {
        const tot = billTotal(bill), pd = billPaidAmount(bill), outd = Math.max(0, tot - pd);
        const st = bill.status;
        infoHtml += '<div class="ocr-match-grid">' +
          '<div><span>청구 합계</span><b>' + won(tot) + '원</b></div>' +
          '<div><span>수납액</span><b>' + won(pd) + '원</b></div>' +
          '<div><span>미납액</span><b class="' + (outd > 0 ? 'red' : 'green') + '">' + won(outd) + '원</b></div>' +
          '<div><span>납부 상태</span><b><span class="badge ' + (st === 'paid' ? 'green' : st === 'partial' ? 'amber' : 'red') + '">' + STATUS_LABEL[st] + '</span></b></div>' +
        '</div>';
        if (st === 'paid') {
          actionHtml = '<div class="ocr-actions">' +
            '<button type="button" class="btn" disabled>✅ 이미 완납된 세대입니다</button>' +
            '<button type="button" class="btn ghost" data-ocr="act-add-other"' + (amount <= 0 ? ' disabled' : '') + '>➕ 미등록 금액 ' + won(amount) + '원을 기타 항목에 추가</button>' +
          '</div>';
        } else {
          let hint = '';
          if (amount <= 0) hint = '입금 금액을 입력하면 부분납 금액을 계산합니다.';
          else if (outd > 0 && amount === outd) hint = '💡 입금액이 미납액 ' + won(outd) + '원과 일치합니다 → [완납 처리]를 누르세요.';
          else if (amount === tot) hint = '💡 입금액이 청구금액과 일치합니다 → [완납 처리]를 누르세요.';
          else if (outd > 0 && amount < outd) hint = '💡 입금액이 미납액보다 적습니다 → [부분납 반영]을 누르세요.';
          else if (outd > 0 && amount > outd) hint = '⚠️ 입금액이 미납액보다 큽니다. 확인 후 [완납 처리]하세요.';
          actionHtml = '<div class="ocr-actions">' +
            '<button type="button" class="btn primary" data-ocr="act-paid">✅ 완납 처리' + (amount > 0 ? ' (입금액 ' + won(amount) + '원)' : '') + '</button>' +
            '<button type="button" class="btn" data-ocr="act-partial"' + (amount <= 0 ? ' disabled' : '') + '>💸 부분납 반영 (입금액 ' + won(amount) + '원)</button>' +
            '<button type="button" class="btn ghost" data-ocr="act-add-other"' + (amount <= 0 ? ' disabled' : '') + '>➕ 미등록 금액 ' + won(amount) + '원을 기타 항목에 추가</button>' +
          '</div><p class="small muted ocr-hint">' + esc(hint) + '</p>';
        }
      } else {
        infoHtml += '<div class="ocr-no-bill">이 달(' + esc(ymLabel(month)) + ') 청구서가 아직 없습니다.</div>';
        actionHtml = '<div class="ocr-actions">' +
          '<button type="button" class="btn primary" data-ocr="act-create"' + (amount <= 0 ? ' disabled' : '') + '>➕ 미등록 금액 ' + won(amount) + '원을 기타 항목 새 청구로 반영 + 완납 처리</button>' +
        '</div><p class="small muted ocr-hint">영수증 금액이 청구 내역에 없는 경우, 기타 항목으로 새 청구를 만들고 완납 처리합니다.</p>';
      }
      infoHtml += '</div>';
    }

    root.innerHTML = '' +
      '<div class="ocr-top">' +
        '<label class="field-inline">청구 월 <select id="ocrMonth" class="input">' + monthOpts + '</select></label>' +
        '<button type="button" class="btn sm" data-ocr="sample-receipt">🏦 샘플 입금 영수증으로 시연</button>' +
        '<button type="button" class="btn sm" data-ocr="sample-bill">🧾 샘플 종이고지서로 시연</button>' +
      '</div>' +
      '<div class="ocr-grid">' +
        '<div class="ocr-left">' +
          '<div id="ocrDrop" class="dropzone ocr-drop">' +
            '<div class="dz-icon">📷</div>' +
            '<b>영수증 · 납부확인증 · 종이고지서 사진을 여기로 끌어다 놓으세요</b>' +
            '<span>.png · .jpg · .jpeg · .webp · .bmp 이미지 · 글자가 크게 찍힌 사진일수록 정확합니다 · 이미지는 브라우저 밖으로 나가지 않습니다</span>' +
            '<label class="btn primary">이미지 선택<input type="file" id="ocrFile" accept="image/*" hidden></label>' +
          '</div>' +
          (ocrState.busy ? '<div class="ocr-progress"><div class="progress"><i id="ocrProgressBar" style="width:0%"></i></div><span id="ocrProgressText" class="small muted">OCR 엔진 준비 중…</span></div>' : '') +
          (ocrState.err ? '<div class="warn-box ocr-err">⚠️ ' + esc(ocrState.err) + '</div>' : '') +
          (ocrState.sampleNote ? '<p class="small muted ocr-sample-note">' + esc(ocrState.sampleNote) + '</p>' : '') +
          (ocrState.imgUrl ? '<div class="ocr-preview"><img src="' + ocrState.imgUrl + '" alt="인식한 이미지 미리보기"></div>' : '') +
          (ocrState.text ? '<details class="ocr-raw"><summary>인식된 원문 보기 (' + ocrState.text.split(/\r?\n/).filter(Boolean).length + '줄)</summary><pre>' + esc(ocrState.text) + '</pre></details>' : '') +
        '</div>' +
        '<div class="ocr-right">' +
          '<div class="ocr-card">' +
            '<div class="step-head"><span class="step-no">1</span><h4>OCR 인식 결과 (수정 가능)</h4></div>' +
            '<div class="ocr-fields">' +
              '<label class="ocr-field"><span>호수</span><input id="ocrRoom" class="input" value="' + esc(p.room || '') + '" placeholder="예: 302" inputmode="numeric"></label>' +
              '<label class="ocr-field"><span>입금 금액 (원)</span><input id="ocrAmount" class="input" value="' + (amount ? amount : '') + '" placeholder="예: 131000" inputmode="numeric"></label>' +
              '<label class="ocr-field"><span>입금자명</span><input id="ocrName" class="input" value="' + esc(p.name || '') + '" placeholder="예: 강소율"></label>' +
              '<label class="ocr-field"><span>입금일자</span><input id="ocrDate" class="input" value="' + esc(p.date || '') + '" placeholder="예: 2026-11-28"></label>' +
            '</div>' +
          '</div>' +
          '<div class="ocr-card">' +
            '<div class="step-head"><span class="step-no">2</span><h4>세입자 매칭 · ' + esc(ymLabel(month)) + ' 청구</h4>' +
              (cands.length ? '<span class="small muted">자동 매칭 후보 ' + cands.length + '건</span>' : '') + '</div>' +
            '<select id="ocrTenant" class="input ocr-tenant-select">' + optList.join('') + '</select>' +
            infoHtml +
            '<div class="step-head" style="margin-top:14px"><span class="step-no">3</span><h4>확인 후 반영</h4></div>' +
            actionHtml +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function openOcrModal() {
    ocrState = {
      month: ui.billYm || currentYm(),
      busy: false, err: '', text: '', sampleNote: '',
      parsed: { room: '', amount: 0, name: '', date: '' },
      tenantId: '', userPicked: false, imgUrl: ''
    };
    const wrap = openModal({
      title: '📷 영수증 · 종이고지서 OCR 자동 수납 인식',
      size: 'ocr-modal',
      bodyHtml: '<div id="ocrRoot"></div>',
      onMount: function (w) {
        bindOcrEvents(w);
        renderOcr(w);
        // 모달을 여는 동안 OCR 엔진(한국어+영어)을 미리 불러 둡니다.
        ensureOcrWorker().catch(function (err) {
          console.warn('OCR 엔진 로드 실패', err);
          if (ocrState && !ocrState.busy && !ocrState.text) {
            ocrState.err = 'OCR 엔진을 불러오지 못했습니다. (' + (err && err.message ? err.message : err) + ') 아래 칸에 호수와 금액을 직접 입력해도 매칭·처리할 수 있습니다.';
            if (document.body.contains(w)) renderOcr(w);
          }
        });
      }
    });
    return wrap;
  }

  /* ============================================================
     12. 업체 설정
     ============================================================ */
  function renderSettings() {
    const s = state.settings;
    const cloudOn = isCloud();
    const cloudCard = cloudOn ? (
      '<div class="card cloud-info-card">' +
        '<div class="card-head"><div><h3>☁️ 클라우드 · 직원 초대</h3><p class="sub">다른 직원이 아래 초대 코드로 합류하면 같은 업체 데이터를 함께 사용합니다.</p></div>' +
          '<span class="pill blue">' + (state.meta && state.meta.role === 'owner' ? '대표 계정' : (isRemoteMode() ? '🛠️ 운영자 원격지원' : '직원 계정')) + '</span></div>' +
        '<div class="invite-box"><div><span class="small muted">직원 초대 코드 (8자리)</span><b id="inviteCodeText">' + esc((state.meta && state.meta.inviteCode) || '--------') + '</b></div>' +
          '<button type="button" class="btn primary sm" data-action="copy-invite">코드 복사</button></div>' +
        '<div class="cloud-meta">' +
          '<div><span>로그인 계정</span><b>' + esc(cloud.email || '') + '</b></div>' +
          '<div><span>동기화 상태</span><b>' + (cloud.status === 'syncing' ? '동기화 중…' : cloud.status === 'error' ? '오류: ' + esc(cloud.error) : '동기화됨' + (cloud.lastSyncAt ? ' · ' + new Date(cloud.lastSyncAt).toLocaleTimeString('ko-KR') : '')) + '</b></div>' +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn sm" data-action="sync-now">🔄 지금 동기화</button>' +
          (isRemoteMode() ? '' : '<button type="button" class="btn sm" data-action="open-switch">🏢 업체 전환 / 새 업체</button>' +
          '<button type="button" class="btn sm danger-ghost" data-action="cloud-logout">로그아웃</button>') +
        '</div>' +
      '</div>') : '';
    const sendCard = sendConfigCardHtml();
    return '' +
      '<div class="page-head"><div><h2>업체 설정</h2><p class="sub">고지서와 안내 문자에 표시되는 관리업체 정보, 입금 계좌, 기본 납부기한을 설정합니다. ' + (cloudOn ? '설정은 업체 클라우드 DB에 저장되어 모든 기기에서 동기화됩니다.' : '설정은 이 브라우저에 자동 저장됩니다.') + '</p></div></div>' +
      '<div class="settings-grid">' +
        '<div class="stack">' +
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
            '<label class="form-field span2"><span>금융결제원 지로번호 (선택 · 7자리)</span><input id="setGiroNo" class="input" inputmode="numeric" maxlength="7" value="' + esc(s.giroNo || '') + '" placeholder="예: 1234567 (비워 두면 계좌 납부용)"><small class="field-help">실제 은행 공과금 수납기(ATM) 스캔 수납을 쓰시려면 금융결제원 지로 이용기관 등록 후 발급받은 7자리 지로번호가 필요합니다.</small></label>' +
            '<label class="form-field span2"><span>입금 안내 문구 (스마트 고지서 하단)</span><input id="setBillMemo" class="input" value="' + esc(s.billMemo) + '" placeholder="예: 입금 시 세입자 성함(호수)으로 입금해 주세요."></label>' +
          '</div>' +
          '<div class="form-actions"><button type="button" class="btn primary" data-action="save-settings">설정 저장</button></div>' +
        '</div>' +
        sendCard +
        '</div>' +
        '<div class="stack">' +
          cloudCard +
          (cloudOn ? '' : (
          '<div class="card">' +
            '<h3>샘플 데이터</h3>' +
            '<p class="sub">가상의 건물 2동(해오름빌 8세대 · 다온빌리지 6세대) 샘플로 모든 기능을 바로 체험할 수 있습니다.</p>' +
            '<div class="btn-row">' +
              '<button type="button" class="btn" data-action="load-sample">✨ 샘플 데이터 불러오기</button>' +
              '<button type="button" class="btn danger-ghost" data-action="reset-all">전체 데이터 초기화</button>' +
            '</div>' +
            '<p class="small muted" style="margin-top:10px">현재: 건물 ' + state.buildings.length + '동 · 세입자 ' + state.tenants.length + '명 · 청구 기록 ' + Object.keys(state.bills).length + '건</p>' +
          '</div>')) +
          (cloudOn && !isRemoteMode() ? (
          '<div class="card">' +
            '<h3>데이터 정리</h3>' +
            '<p class="sub">이 업체의 모든 건물·세입자·청구 기록을 지워 <b>빈 업체 상태</b>로 만듭니다. 업체 설정과 초대 코드는 유지되며, 클라우드에서도 삭제됩니다.</p>' +
            '<div class="btn-row"><button type="button" class="btn danger-ghost" data-action="reset-all">전체 데이터 초기화</button></div>' +
            '<p class="small muted" style="margin-top:10px">현재: 건물 ' + state.buildings.length + '동 · 세입자 ' + state.tenants.length + '명 · 청구 기록 ' + Object.keys(state.bills).length + '건</p>' +
          '</div>') : '') +
          '<div class="card">' +
            '<h3>데이터 백업 · 복원</h3>' +
            '<p class="sub">' + (cloudOn
              ? '모든 데이터는 업체 클라우드 DB에 자동 저장됩니다. JSON 파일로 백업해 두거나 다른 업체에 복원할 수도 있습니다.'
              : '모든 데이터는 이 브라우저(localStorage)에만 저장됩니다. JSON 파일로 백업하고 다른 PC·브라우저에서 복원하세요.') + '</p>' +
            '<div class="btn-row">' +
              '<button type="button" class="btn" data-action="backup-json">JSON 백업 다운로드</button>' +
              '<button type="button" class="btn" data-action="restore-json">JSON 복원</button>' +
              '<input type="file" id="restoreJsonFile" accept=".json,application/json" hidden>' +
            '</div>' +
          '</div>' +
          '<div class="card">' +
            '<h3>이용 안내</h3>' +
            '<p class="sub">' + (cloudOn
              ? '· 모든 데이터는 <b>업체 전용 클라우드 DB</b>에 저장되어 다른 PC·스마트폰에서 로그인해도 그대로 보입니다.<br>' +
                '· 새로 만든 세입자·청구·수납은 바꾸는 즉시 자동 저장·동기화됩니다(우측 상단 ☁️ 배지로 상태 확인).<br>' +
                '· 같은 업체 직원은 초대 코드로 합류해 데이터를 함께 씁니다. 다른 업체와는 데이터가 완전히 분리됩니다.<br>' +
                '· 스마트 고지서 링크(<code>?bill=...</code>)에는 고지서 내용이 압축되어 들어가 세입자 폰에서 서버 없이 열립니다.<br>' +
                '· 샘플 데이터의 이름·연락처·계좌는 모두 가상의 값입니다.'
              : '· 모든 데이터는 <b>이 브라우저에만</b> 저장되며 서버로 전송되지 않습니다.<br>' +
                '· 스마트 고지서 링크(<code>?bill=...</code>)에는 고지서 내용이 압축되어 들어가 세입자 폰에서 서버 없이 열립니다.<br>' +
                '· 브라우저 데이터를 지우면 기록도 사라지니 JSON 백업을 주기적으로 받아 두세요.<br>' +
                '· 샘플 데이터의 이름·연락처·계좌는 모두 가상의 값입니다.') + '</p>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function sendConfigCardHtml() {
    const cfg = sendConfigOf();
    const info = sendConfigStatusInfo(cfg);
    const keySaved = !!cfg.apiKey, secSaved = !!cfg.apiSecret;
    const agencyOpts = ['solapi', 'aligo'].map(function (k) {
      return '<option value="' + k + '"' + (cfg.agency === k ? ' selected' : '') + '>' + esc(SEND_AGENCY_LABEL[k]) + '</option>';
    }).join('');
    const channelOpts = ['alimtalk', 'lms', 'sms'].map(function (k) {
      return '<option value="' + k + '"' + (cfg.channel === k ? ' selected' : '') + '>' + esc(SEND_CHANNEL_LABEL[k]) + '</option>';
    }).join('');
    return '<div class="card send-config-card" id="sendConfigCard">' +
      '<div class="card-head">' +
        '<div><h3>📮 문자 · 알림톡 발송 연동</h3>' +
        '<p class="sub">관리비 정산 화면에서 세입자에게 스마트 고지서를 문자(LMS/SMS)·카카오 알림톡으로 바로 보낼 때 쓰는 발송 대행사 설정입니다. 시연 모드이면 실제 발송 없이 데모로 동작합니다.</p></div>' +
        '<span class="pill blue">발송 연동</span>' +
      '</div>' +
      '<div class="send-status-strip">' +
        '<span class="send-mode-pill ' + (info.live ? 'live' : 'demo') + '" id="sendConfigModeBadge">' + info.modeLabel + '</span>' +
        '<span id="sendConfigStatusText" class="' + (info.ok ? 'ok' : 'warn') + '">' + esc(info.text) + '</span>' +
      '</div>' +
      '<div class="form-grid">' +
        '<label class="form-field"><span>발송 대행사</span><select id="scAgency" class="input">' + agencyOpts + '</select></label>' +
        '<label class="form-field"><span>발신번호 (대행사 사전 등록 번호)</span><input id="scSenderNo" class="input" value="' + esc(cfg.senderNo) + '" placeholder="예: 02-0000-0000" inputmode="tel"></label>' +
        '<label class="form-field"><span>API Key (Solapi) / User ID (Aligo)</span><input id="scApiKey" class="input" type="password" autocomplete="off" value="" placeholder="' + (keySaved ? '•••••••• 저장됨 · 변경 시에만 새로 입력' : '대행사에서 발급받은 API Key / User ID') + '" data-saved="' + (keySaved ? '1' : '0') + '">' +
          '<small class="field-help">' + (keySaved ? '🔒 저장됨 · 화면에 표시하지 않습니다(마스킹).' : '아직 입력되지 않았습니다.') + '</small></label>' +
        '<label class="form-field"><span>API Secret (Solapi) / API Key (Aligo)</span><input id="scApiSecret" class="input" type="password" autocomplete="off" value="" placeholder="' + (secSaved ? '•••••••• 저장됨 · 변경 시에만 새로 입력' : '대행사에서 발급받은 API Secret / API Key') + '" data-saved="' + (secSaved ? '1' : '0') + '">' +
          '<small class="field-help">' + (secSaved ? '🔒 저장됨 · 화면에 표시하지 않습니다(마스킹).' : '아직 입력되지 않았습니다.') + '</small></label>' +
        '<label class="form-field"><span>기본 발송 채널</span><select id="scChannel" class="input">' + channelOpts + '</select></label>' +
        '<label class="form-field"><span>카카오 알림톡 템플릿 ID (선택)</span><input id="scTemplateId" class="input" value="' + esc(cfg.templateId) + '" placeholder="예: KA01TP… / tpl_code"></label>' +
        '<label class="form-field"><span>카카오 발신 프로필 ID / 발신키 (선택)</span><input id="scKakaoPfId" class="input" value="' + esc(cfg.kakaoPfId) + '" placeholder="Solapi pfId · Aligo senderkey"></label>' +
        '<label class="form-field"><span>발송 모드</span><select id="scMode" class="input">' +
          '<option value="demo"' + (cfg.mode !== 'live' ? ' selected' : '') + '>시연 모드 (기본 · 실제 발송 안 됨)</option>' +
          '<option value="live"' + (cfg.mode === 'live' ? ' selected' : '') + '>실발송 (Edge Function 경유)</option>' +
        '</select></label>' +
        '<label class="form-field span2"><span>Edge Function URL (실발송 프록시)</span><input id="scEdgeUrl" class="input" type="url" value="' + esc(cfg.edgeUrl) + '" placeholder="https://<project-ref>.supabase.co/functions/v1/send-bills">' +
          '<small class="field-help">브라우저에서 발송 대행사 API를 직접 호출하지 않고 Supabase Edge Function(<code>send-bills</code>)을 거쳐 발송합니다. 실발송 모드에서는 https:// 주소가 필요합니다.</small></label>' +
      '</div>' +
      '<p class="send-security-note">🔒 API 키·시크릿은 이 업체 전용 DB(<code>settings_meta</code> · key <code>send_config</code>)에 저장되며 화면에는 마스킹되어 표시됩니다. 발송 요청 본문에 키를 담지 않으며, 실제 운영 시에는 Supabase Edge Function 환경변수(Secrets)에 보관하는 것을 권장합니다.</p>' +
      '<div class="form-actions">' +
        ((keySaved || secSaved) ? '<button type="button" class="btn sm ghost" data-action="clear-send-keys" style="margin-right:8px">저장된 API 키 삭제</button>' : '') +
        '<button type="button" class="btn primary" data-action="save-send-config">발송 연동 설정 저장</button>' +
      '</div>' +
    '</div>';
  }

  function saveSendConfigFromUi() {
    const g = function (id) { const el = document.getElementById(id); return el ? el.value : ''; };
    const prev = sendConfigOf();
    const mode = g('scMode') === 'live' ? 'live' : 'demo';
    const edgeUrl = g('scEdgeUrl').trim();
    const senderNo = g('scSenderNo').trim();
    const apiKeyIn = g('scApiKey');
    const apiSecretIn = g('scApiSecret');
    if (mode === 'live') {
      if (!/^https:\/\//i.test(edgeUrl)) { showToast('실발송 모드에서는 https://로 시작하는 Edge Function URL을 입력해 주세요.', 'error'); return; }
      if (!senderNo) { showToast('실발송 모드에서는 사전 등록된 발신번호를 입력해 주세요.', 'error'); return; }
    } else if (senderNo && phoneDigits(senderNo).length < 8) {
      showToast('발신번호는 숫자 8자리 이상으로 입력해 주세요.', 'error'); return;
    }
    if (edgeUrl && !/^https?:\/\//i.test(edgeUrl)) { showToast('Edge Function URL은 https://로 시작해야 합니다.', 'error'); return; }
    const next = normalizeSendConfig({
      agency: g('scAgency') === 'aligo' ? 'aligo' : 'solapi',
      senderNo: senderNo,
      apiKey: apiKeyIn ? apiKeyIn.trim() : prev.apiKey,
      apiSecret: apiSecretIn ? apiSecretIn.trim() : prev.apiSecret,
      channel: g('scChannel'),
      templateId: g('scTemplateId').trim(),
      kakaoPfId: g('scKakaoPfId').trim(),
      mode: mode,
      edgeUrl: edgeUrl
    });
    if (!state.meta) state.meta = {};
    state.meta.sendConfig = next;
    save();
    render();
    showToast('발송 연동 설정을 저장했습니다.' + (mode === 'live' && isLiveSendConfig(next) ? ' (실발송 모드)' : ' (시연 모드 · 실제 발송 안 됨)'), 'success');
  }

  function askClearSendKeys() {
    const prev = sendConfigOf();
    if (!prev.apiKey && !prev.apiSecret) return;
    confirmModal({
      title: '저장된 API 키 삭제',
      message: '이 업체 DB에 저장된 <b>API Key · API Secret</b>을 삭제할까요?<br>발송 대행사 설정(대행사·발신번호·채널 등)은 그대로 유지됩니다.',
      okText: '키 삭제', danger: true
    }).then(function (ok) {
      if (!ok) return;
      const next = sendConfigOf(); next.apiKey = ''; next.apiSecret = '';
      if (!state.meta) state.meta = {};
      state.meta.sendConfig = next; save(); render();
      showToast('저장된 API 키를 삭제했습니다.');
    });
  }

  function saveSettings() {
    const g = function (id) { const el = document.getElementById(id); return el ? el.value : ''; };
    const companyName = g('setCompanyName').trim();
    if (!companyName) { showToast('관리업체명을 입력해 주세요.', 'error'); return; }
    const dueType = g('setDueType') === 'day' ? 'day' : 'eom';
    let dueDay = Math.round(Number(g('setDueDay')) || 25);
    dueDay = Math.min(28, Math.max(1, dueDay));
    const giroNo = g('setGiroNo').replace(/\D/g, '');
    if (giroNo && giroNo.length !== 7) {
      showToast('지로번호는 숫자 7자리로 입력해 주세요. (비워 두면 계좌 납부용)', 'error');
      return;
    }
    state.settings = Object.assign({}, state.settings, {
      companyName: companyName,
      contact: g('setContact').trim(),
      bankName: g('setBankName').trim(),
      accountNo: g('setAccountNo').trim(),
      accountHolder: g('setAccountHolder').trim(),
      dueType: dueType,
      dueDay: dueDay,
      billMemo: g('setBillMemo').trim(),
      giroNo: giroNo
    });
    save();
    render();
    showToast('업체 설정을 저장했습니다.', 'success');
  }

  function askLoadSample() {
    if (isCloud()) { showToast('클라우드 정식판에서는 샘플 데이터를 불러올 수 없습니다. 데모 체험 모드에서 사용해 주세요.', 'error'); return; }
    const hasData = state.tenants.length > 0 || Object.keys(state.bills).length > 0;
    const doIt = function () {
      const keepSettings = state.settings;
      const keepSendCfg = (state.meta && state.meta.sendConfig) ? normalizeSendConfig(state.meta.sendConfig) : null;
      state = buildSampleState();
      if (keepSendCfg) state.meta = Object.assign({}, state.meta, { sendConfig: keepSendCfg });
      if (keepSettings && keepSettings.companyName) {
        state.settings.companyName = keepSettings.companyName;
        state.settings.contact = keepSettings.contact;
        state.settings.bankName = keepSettings.bankName;
        state.settings.accountNo = keepSettings.accountNo;
        state.settings.accountHolder = keepSettings.accountHolder;
        state.settings.billMemo = keepSettings.billMemo;
        state.settings.dueType = keepSettings.dueType;
        state.settings.dueDay = keepSettings.dueDay;
        state.settings.giroNo = keepSettings.giroNo || '';
      }
      ensureBillsForMonth(currentYm());
      ui.tenantBuilding = 'all'; ui.tenantSearch = ''; ui.tenantShowMoved = false; ui.tenantSelected = {};
      ui.billBuilding = state.buildings.length ? state.buildings[0].id : 'all';
      ui.billYm = currentYm();
      ui.billSelected = {};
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
    if (isRemoteMode()) { showToast('원격지원 모드에서는 전체 초기화를 실행할 수 없습니다.', 'error'); return; }
    confirmModal({
      title: '전체 데이터 초기화',
      message: '모든 건물·세입자·청구 기록이 삭제되어 <b>내 데이터만 쓰는 빈 상태</b>가 됩니다.<br>업체 설정은 유지되며, 되돌릴 수 없습니다. 계속할까요?',
      okText: '초기화', danger: true
    }).then(function (ok) {
      if (!ok) return;
      const keepSendCfg = (state.meta && state.meta.sendConfig) ? normalizeSendConfig(state.meta.sendConfig) : null;
      state = normalizeState({ settings: state.settings, buildings: [], tenants: [], bills: {}, allocations: {}, meta: keepSendCfg ? { sendConfig: keepSendCfg } : {} });
      cloudAttachMeta();
      ui.tenantBuilding = 'all'; ui.tenantSearch = ''; ui.tenantShowMoved = false; ui.tenantSelected = {};
      ui.billBuilding = 'all'; ui.billYm = currentYm();
      ui.billSelected = {};
      save(); render();
      showToast('모든 데이터를 초기화했습니다. 이제 내 데이터만으로 시작합니다.');
    });
  }

  /* ============================================================
     12-B. 고객센터 · 원격지원 · 운영자 콘솔 (v3)
     ============================================================ */
  function kstYmd(iso) {
    if (!iso) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return String(iso);
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const k = new Date(d.getTime() + 9 * 3600 * 1000);
    return k.getUTCFullYear() + '-' + pad2(k.getUTCMonth() + 1) + '-' + pad2(k.getUTCDate());
  }
  function kstDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const k = new Date(d.getTime() + 9 * 3600 * 1000);
    return k.getUTCFullYear() + '.' + pad2(k.getUTCMonth() + 1) + '.' + pad2(k.getUTCDate()) + ' ' + pad2(k.getUTCHours()) + ':' + pad2(k.getUTCMinutes());
  }
  function isRemoteMode() { return appMode === 'cloud' && !!cloud.remoteAsAdmin; }
  function companyBlocked() {
    return appMode === 'cloud' && !!(cloud.company && (cloud.company.status === 'suspended' || cloud.company.status === 'expired'));
  }

  async function loadActiveNotices() {
    if (!sb) { cloud.notices = []; return; }
    try {
      const r = await sb.from('system_notices').select('id, title, content, level, is_active, created_at').eq('is_active', true).order('created_at', { ascending: false });
      if (r.error) throw r.error;
      cloud.notices = r.data || [];
    } catch (e) {
      console.warn('전체 공지 조회 실패', e);
      cloud.notices = [];
    }
  }

  let _noticeRefreshBusy = false;
  /* 전체 공지 비활성화·삭제는 RLS 때문에 실시간 이벤트가 업체 화면에 닿지 않을 수 있어
     주기적·화면 복귀 시 재조회로 대시보드 배너를 최신 상태로 유지한다. */
  async function refreshActiveNotices() {
    if (appMode !== 'cloud' || !cloud.ready || cloud.remoteAsAdmin || !sb) return;
    if (document.hidden || _noticeRefreshBusy) return;
    const sig = function () {
      return JSON.stringify((cloud.notices || []).map(function (n) { return [n.id, n.title, n.content, n.level, n.is_active, n.created_at]; }));
    };
    const before = sig();
    _noticeRefreshBusy = true;
    try { await loadActiveNotices(); } catch (e) { /* noop */ }
    _noticeRefreshBusy = false;
    if (before !== sig() && appMode === 'cloud' && ui.tab === 'dashboard') render();
  }

  async function loadSupportTickets() {
    if (!sb || !cloud.companyId) { cloud.tickets = []; return; }
    try {
      const r = await sb.from('support_tickets').select('*').eq('company_id', cloud.companyId).order('created_at', { ascending: false });
      if (r.error) throw r.error;
      cloud.tickets = r.data || [];
    } catch (e) {
      console.warn('문의 내역 조회 실패', e);
      cloud.tickets = [];
    }
  }

  function renderNoticeBanners() {
    if (!isCloud() || !cloud.notices || !cloud.notices.length) return '';
    return cloud.notices.map(function (n) {
      const warn = n.level === 'warning';
      return '<div class="notice-banner' + (warn ? ' warning' : '') + '" data-notice-id="' + esc(n.id) + '">' +
        '<span class="notice-ico">' + (warn ? '⚠️' : '📢') + '</span>' +
        '<div class="notice-main"><b>' + esc(n.title || '') + '</b>' + (n.content ? '<p>' + esc(n.content) + '</p>' : '') + '</div>' +
        '<span class="notice-date">' + esc(kstYmd(n.created_at)) + '</span>' +
      '</div>';
    }).join('');
  }

  function supportTicketListHtml() {
    const list = cloud.tickets || [];
    if (!list.length) return '<div class="empty-inline">아직 접수한 문의가 없습니다. 궁금한 점이나 오류가 있으면 왼쪽에서 접수해 주세요.</div>';
    return list.map(function (t) {
      const st = t.status || 'open';
      return '<div class="ticket-item' + (st === 'resolved' ? ' resolved' : '') + '" data-ticket-id="' + esc(t.id) + '">' +
        '<div class="ticket-top">' +
          '<span class="badge ' + (TICKET_STATUS_CLASS[st] || 'gray') + '">' + esc(TICKET_STATUS_LABEL[st] || st) + '</span>' +
          '<span class="pill gray">' + esc(TICKET_CATEGORY_LABEL[t.category] || t.category || '') + '</span>' +
          '<span class="ticket-date">' + esc(kstYmd(t.created_at)) + '</span>' +
        '</div>' +
        '<div class="ticket-title">' + esc(t.title || '') + '</div>' +
        '<div class="ticket-msg">' + esc(t.message || '') + '</div>' +
        (t.admin_reply
          ? '<div class="ticket-reply"><div class="tr-head">🛠️ 운영자 답변<span>' + esc(kstYmd(t.replied_at)) + '</span></div><p>' + esc(t.admin_reply) + '</p></div>'
          : '<div class="ticket-wait">⏳ 운영자가 확인 중입니다. 답변이 등록되면 여기에 바로 표시됩니다.</div>') +
      '</div>';
    }).join('');
  }

  function renderBlockedScreen() {
    const co = cloud.company || {};
    const status = co.status === 'suspended' ? 'suspended' : 'expired';
    const expYmd = kstYmd(co.expires_at);
    const suspended = status === 'suspended';
    return '<div class="blocked-wrap"><div class="blocked-card">' +
      '<div class="blocked-ico">' + (suspended ? '⏸️' : '⏰') + '</div>' +
      '<h2>' + (suspended ? '이용이 일시정지되었습니다' : '이용 기간이 만료되었습니다') + '</h2>' +
      '<p>' + (suspended
        ? '이 업체의 이용이 일시정지되어 현재 작업 화면을 열 수 없습니다.<br>사유가 궁금하거나 재개를 원하시면 고객센터에서 문의해 주세요.'
        : '이 업체의 이용 기간이 만료되어 현재 작업 화면을 열 수 없습니다.<br>이용 연장이나 문의는 고객센터에서 남겨 주세요.') + '</p>' +
      '<div class="blocked-meta">' +
        '<div><span>업체</span><b>' + esc(co.name || '') + '</b></div>' +
        '<div><span>요금제</span><b>' + esc(PLAN_LABEL[co.plan || 'trial'] || '') + '</b></div>' +
        '<div><span>이용 만료일</span><b>' + esc(expYmd || '-') + '</b></div>' +
      '</div>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn primary" data-action="goto-tab" data-tab="support">💬 고객센터에서 문의하기</button>' +
        '<button type="button" class="btn" data-action="cloud-logout">로그아웃</button>' +
      '</div>' +
    '</div></div>';
  }

  /* 고객센터 상단 — 사용 매뉴얼 PDF 다운로드 배너 (데모 체험·클라우드 정식판 공통) */
  function manualDownloadBannerHtml() {
    return '<div class="manual-banner" id="manualBanner">' +
      '<div class="manual-banner-info">' +
        '<div class="manual-banner-ico" aria-hidden="true">📘</div>' +
        '<div><b>빌라매니저 사용 매뉴얼 (PDF)</b>' +
        '<p>도입 첫날 준비부터 세입자 이관 · 관리비 정산 · 스마트 고지서 · 고객센터까지 28쪽 전체 안내서입니다. 내려받아 보관하거나 인쇄해 두세요.</p></div>' +
      '</div>' +
      '<div class="manual-banner-actions">' +
        '<a class="btn primary manual-download-btn" href="assets/villa-manager-manual.pdf" download="빌라매니저_사용매뉴얼.pdf" type="application/pdf">📘 사용 매뉴얼 (PDF) 다운로드</a>' +
        '<a class="manual-open-link" href="assets/villa-manager-manual.pdf" target="_blank" rel="noopener">새 탭에서 열기</a>' +
      '</div>' +
    '</div>';
  }

  function renderSupport() {
    if (!isCloud()) {
      return '<div class="page-head"><div><h2>고객센터 · 원격지원</h2><p class="sub">문의 접수와 원격지원 허용은 클라우드 정식판(업체 로그인)에서 이용할 수 있습니다.</p></div></div>' +
        manualDownloadBannerHtml() +
        '<div class="card empty-card"><div class="empty-ico">💬</div><h3>클라우드 정식판 전용 기능입니다</h3>' +
        '<p>지금은 데모 체험 모드입니다. 업체 계정으로 로그인하면 문의 접수 · 운영자 답변 확인 · 원격지원 허용을 사용할 수 있습니다.</p>' +
        '<button type="button" class="btn primary" data-action="go-cloud-login">☁️ 정식판 로그인 화면으로</button></div>';
    }
    const co = cloud.company || {};
    const plan = co.plan || 'trial';
    const status = co.status || 'active';
    const expYmd = kstYmd(co.expires_at);
    const dd = expYmd ? daysBetween(todayYMD(), expYmd) : null;
    const ddayText = dd == null ? '' : (dd > 0 ? 'D-' + dd : dd === 0 ? 'D-DAY' : (-dd) + '일 경과');
    const remoteOn = !!co.remote_support_enabled;
    const isOwner = cloud.role === 'owner';
    const tickets = cloud.tickets || [];
    return '' +
      '<div class="page-head">' +
        '<div><h2>고객센터 · 원격지원</h2><p class="sub">이용 중 불편한 점을 접수하면 운영자가 답변합니다. 운영자에게 데이터 점검을 허용할 때만 아래 원격지원 스위치를 켜 주세요.</p></div>' +
        '<div class="head-actions"><span class="badge ' + (status === 'active' ? 'green' : status === 'suspended' ? 'amber' : 'red') + '">' + esc(COMPANY_STATUS_LABEL[status] || status) + '</span></div>' +
      '</div>' +
      manualDownloadBannerHtml() +
      '<div class="support-grid">' +
        '<div class="support-col">' +
          '<div class="card">' +
            '<div class="card-head"><div><h3>현재 이용 플랜</h3><p class="sub">플랜 변경 · 결제 문의는 아래 문의 접수로 남겨 주세요.</p></div>' +
              '<span class="pill blue">' + esc(PLAN_LABEL[plan] || plan) + '</span></div>' +
            '<div class="plan-grid">' +
              '<div><span>요금제</span><b>' + esc(PLAN_LABEL[plan] || plan) + '</b></div>' +
              '<div><span>이용 상태</span><b class="st-' + esc(status) + '">' + esc(COMPANY_STATUS_LABEL[status] || status) + '</b></div>' +
              '<div><span>이용 만료일</span><b>' + esc(expYmd || '-') + (ddayText ? ' <small>(' + esc(ddayText) + ')</small>' : '') + '</b></div>' +
            '</div>' +
            '<div class="remote-box' + (remoteOn ? ' on' : '') + '">' +
              '<div class="remote-info">' +
                '<b>' + (remoteOn ? '🛠️ 원격지원 허용 중' : '원격지원 꺼짐') + '</b>' +
                '<p>' + (remoteOn ? '운영자가 현재 업체 데이터를 점검할 수 있습니다. 필요 없으면 스위치를 바로 끄세요 — 끄는 즉시 차단됩니다.' : '운영자는 이 업체의 데이터를 열람·수정할 수 없습니다. 점검이 필요할 때만 켜 주세요.') + '</p>' +
              '</div>' +
              '<button type="button" class="remote-toggle' + (remoteOn ? ' on' : '') + '" data-action="toggle-remote" role="switch" aria-checked="' + (remoteOn ? 'true' : 'false') + '" aria-label="원격지원 허용 토글"' + (isOwner ? '' : ' disabled title="대표 계정만 변경할 수 있습니다"') + '><span class="knob"></span><em>' + (remoteOn ? 'ON' : 'OFF') + '</em></button>' +
            '</div>' +
            (isOwner ? '' : '<p class="small muted" style="margin-top:8px">원격지원 허용은 업체 대표 계정만 변경할 수 있습니다.</p>') +
          '</div>' +
          '<div class="card">' +
            '<h3>문의 · 오류 신고 접수</h3>' +
            '<p class="sub">접수된 문의는 운영자 답변과 함께 오른쪽 내역에서 실시간으로 확인할 수 있습니다.</p>' +
            '<div class="form-grid support-form">' +
              '<label class="form-field"><span>카테고리</span><select id="ticketCategory" class="input">' +
                '<option value="usage">사용 문의</option><option value="excel">엑셀 이관 오류</option><option value="billing">고지서·정산</option><option value="feature">기능 요청</option><option value="payment">결제·구독</option>' +
              '</select></label>' +
              '<label class="form-field"><span>제목 *</span><input id="ticketTitle" class="input" placeholder="예: 엑셀 이관 중 오류가 납니다"></label>' +
              '<label class="form-field span2"><span>내용 *</span><textarea id="ticketMessage" class="input" placeholder="어떤 화면에서 어떤 문제가 있었는지 적어 주세요."></textarea></label>' +
            '</div>' +
            '<div class="form-actions"><button type="button" class="btn primary" data-action="submit-ticket" id="ticketSubmitBtn">📨 문의 접수</button></div>' +
          '</div>' +
        '</div>' +
        '<div class="support-col">' +
          '<div class="card">' +
            '<div class="card-head"><div><h3>내 문의 내역</h3><p class="sub">운영자 답변은 실시간으로 반영됩니다.</p></div>' +
              '<span class="pill blue">총 <span id="supportTicketCount">' + tickets.length + '</span>건</span></div>' +
            '<div class="ticket-list" id="supportTicketList">' + supportTicketListHtml() + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  async function submitSupportTicket() {
    if (!isCloud() || !cloud.companyId) return;
    const catEl = document.getElementById('ticketCategory');
    const titleEl = document.getElementById('ticketTitle');
    const msgEl = document.getElementById('ticketMessage');
    const category = catEl ? catEl.value : 'usage';
    const title = titleEl ? titleEl.value.trim() : '';
    const message = msgEl ? msgEl.value.trim() : '';
    if (!title) { showToast('문의 제목을 입력해 주세요.', 'error'); if (titleEl) titleEl.focus(); return; }
    if (!message) { showToast('문의 내용을 입력해 주세요.', 'error'); if (msgEl) msgEl.focus(); return; }
    const btn = document.getElementById('ticketSubmitBtn');
    if (btn) btn.disabled = true;
    const r = await sb.from('support_tickets').insert({
      company_id: cloud.companyId, user_id: cloud.user.id, contact_email: cloud.email || '',
      category: category, title: title, message: message, status: 'open'
    }).select('*').single();
    if (btn) btn.disabled = false;
    if (r.error) { console.error(r.error); showToast('문의 접수 실패: ' + (r.error.message || r.error), 'error'); return; }
    if (titleEl) titleEl.value = '';
    if (msgEl) msgEl.value = '';
    await loadSupportTickets();
    render();
    showToast('문의가 접수되었습니다. 운영자 답변은 이 화면에서 바로 확인할 수 있습니다.', 'success');
  }

  async function toggleRemoteSupport() {
    if (!isCloud() || !cloud.company) return;
    if (cloud.role !== 'owner') { showToast('원격지원 허용은 업체 대표 계정만 변경할 수 있습니다.', 'error'); return; }
    const next = !cloud.company.remote_support_enabled;
    if (next) {
      const ok = await confirmModal({
        title: '원격지원 허용',
        message: '운영자가 <b>이 업체의 세입자 · 고지서 · 설정 데이터를 열람·수정</b>할 수 있게 허용합니다.<br>점검이 끝나면 스위치를 다시 끄면 즉시 차단됩니다. 허용할까요?',
        okText: '허용하기'
      });
      if (!ok) return;
    }
    const r = await sb.rpc('set_company_remote_support', { p_company_id: cloud.companyId, p_enabled: next });
    if (r.error) { console.error(r.error); showToast('원격지원 설정 변경 실패: ' + (r.error.message || r.error), 'error'); return; }
    cloud.company.remote_support_enabled = !!r.data;
    showToast(r.data ? '🛠️ 원격지원을 허용했습니다. 운영자가 점검할 수 있습니다.' : '원격지원을 껐습니다. 운영자 접근이 즉시 차단됩니다.', 'success');
    render();
  }

  /* ---------- 운영자 콘솔 (?admin=1) ---------- */
  let opsUIReady = false;

  function initOpsUI() {
    if (opsUIReady) return;
    opsUIReady = true;
    const root = document.getElementById('opsRoot');
    if (!root) return;
    root.addEventListener('click', onOpsClick);
    root.addEventListener('change', onOpsChange);
    root.addEventListener('input', onOpsInput);
    root.addEventListener('submit', function (e) {
      if (e.target && e.target.id === 'opsLoginForm') { e.preventDefault(); opsSubmitLogin(); }
    });
  }

  function hideAllMainRoots() {
    ['landingRoot', 'adminRoot', 'tenantRoot', 'opsRoot'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
  }

  async function opsCheckAdmin(user) {
    try {
      const r = await sb.from('super_admins').select('user_id, email, role').eq('user_id', user.id).maybeSingle();
      if (r.error) { console.warn('super_admins 확인 실패', r.error); return false; }
      if (!r.data) return false;
      ops.user = user;
      ops.email = r.data.email || user.email || '';
      return true;
    } catch (e) { console.warn(e); return false; }
  }

  function bootOps(sess) {
    if (sess && sess.user) {
      opsCheckAdmin(sess.user).then(function (ok) {
        if (ok) opsEnter();
        else showOpsLogin('');
      });
    } else {
      showOpsLogin('');
    }
  }

  function showOpsLogin(message) {
    appMode = 'ops';
    cloudUnsubscribe();
    opsUnsubscribe();
    hideAllMainRoots();
    const rb = document.getElementById('remoteBanner');
    if (rb) { rb.hidden = true; rb.innerHTML = ''; }
    const root = document.getElementById('opsRoot');
    if (!root) return;
    root.hidden = false;
    initOpsUI();
    root.innerHTML = '<div class="ops-login-wrap"><div class="ops-login-card">' +
      '<div class="ops-login-logo">🛠️</div>' +
      '<h1>빌라매니저 운영자 콘솔</h1>' +
      '<p>운영자 전용 계정으로만 로그인할 수 있습니다.<br>등록되지 않은 계정은 즉시 차단됩니다.</p>' +
      '<form id="opsLoginForm" novalidate>' +
        '<label class="auth-field"><span>운영자 이메일</span><input id="opsEmail" class="input" type="email" autocomplete="username" placeholder="ops@example.com"></label>' +
        '<label class="auth-field"><span>비밀번호</span><input id="opsPassword" class="input" type="password" autocomplete="current-password" placeholder="비밀번호"></label>' +
        '<div id="opsLoginError" class="form-error" ' + (message ? '' : 'hidden') + '>' + esc(message || '') + '</div>' +
        '<button type="submit" id="opsLoginBtn" class="btn primary block lg">🔐 운영자 로그인</button>' +
      '</form>' +
      '<a class="ops-back" href="?">← 일반 업체 로그인 화면으로</a>' +
    '</div></div>';
  }

  async function opsSubmitLogin() {
    if (ops.busy || !sb) return;
    const emailEl = document.getElementById('opsEmail');
    const pwEl = document.getElementById('opsPassword');
    const email = emailEl ? emailEl.value.trim() : '';
    const pw = pwEl ? pwEl.value : '';
    const errBox = document.getElementById('opsLoginError');
    const btn = document.getElementById('opsLoginBtn');
    const fail = function (msg) {
      ops.busy = false;
      if (errBox) { errBox.hidden = false; errBox.textContent = msg; }
      if (btn) { btn.disabled = false; btn.textContent = '🔐 운영자 로그인'; }
    };
    if (!email || !pw) { fail('이메일과 비밀번호를 입력해 주세요.'); return; }
    ops.busy = true;
    if (btn) { btn.disabled = true; btn.textContent = '확인 중…'; }
    const r = await sb.auth.signInWithPassword({ email: email, password: pw });
    if (r.error) { fail(mapAuthError(r.error)); return; }
    const ok = await opsCheckAdmin(r.data.user);
    if (!ok) {
      try { await sb.auth.signOut(); } catch (e) { /* noop */ }
      ops.user = null; ops.email = '';
      fail('등록된 운영자 계정이 아닙니다. 접근이 차단되었습니다.');
      return;
    }
    ops.busy = false;
    await opsEnter();
  }

  async function opsEnter() {
    appMode = 'ops';
    cloudUnsubscribe();
    opsUnsubscribe();
    hideAllMainRoots();
    cloud.remoteAsAdmin = false;
    cloud.companyId = null; cloud.company = null; cloud.ready = false; state = null;
    const rb = document.getElementById('remoteBanner');
    if (rb) { rb.hidden = true; rb.innerHTML = ''; }
    const root = document.getElementById('opsRoot');
    if (!root) return;
    root.hidden = false;
    initOpsUI();
    root.innerHTML = '<div class="ops-shell"><div class="ops-main"><div class="card cloud-loading"><div class="spinner"></div><b>운영자 콘솔 데이터를 불러오는 중…</b><span>잠시만 기다려 주세요.</span></div></div></div>';
    try {
      await opsLoadAll();
    } catch (err) {
      console.error('운영자 콘솔 불러오기 실패', err);
      if (/NOT_SUPER_ADMIN/.test(String((err && err.message) || err))) { ops.user = null; showOpsLogin('운영자 권한이 없습니다.'); return; }
      showOpsLogin('데이터를 불러오지 못했습니다: ' + ((err && err.message) || err));
      return;
    }
    ops.tab = 'overview';
    ops.editingTicketId = null;
    ops.companySearch = ''; ops.companyFilter = 'all'; ops.ticketFilter = 'all';
    opsSubscribe();
    renderOps();
  }

  async function opsLoadAll() {
    const res = await Promise.all([
      sb.rpc('admin_dashboard_stats'),
      sb.rpc('admin_company_overview'),
      sb.from('support_tickets').select('*').order('created_at', { ascending: false }),
      sb.from('system_notices').select('*').order('created_at', { ascending: false })
    ]);
    for (let i = 0; i < res.length; i++) { if (res[i] && res[i].error) throw res[i].error; }
    ops.stats = res[0].data || {};
    ops.companies = res[1].data || [];
    ops.tickets = res[2].data || [];
    ops.notices = res[3].data || [];
  }

  function opsUnsubscribe() {
    if (sb && ops.channel) { try { sb.removeChannel(ops.channel); } catch (e) { /* noop */ } }
    ops.channel = null;
    clearTimeout(ops.refreshTimer);
  }
  function opsSubscribe() {
    opsUnsubscribe();
    if (!sb) return;
    let ch = sb.channel('ops-live-' + Date.now());
    ['support_tickets', 'companies', 'system_notices'].forEach(function (tb) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: tb }, opsOnRemote);
    });
    ops.channel = ch.subscribe();
  }
  function opsOnRemote() {
    if (appMode !== 'ops' || !ops.user) return;
    clearTimeout(ops.refreshTimer);
    // 내 저장의 반향 직후에는 잠시 미루되, 그 사이 다른 기기에서 바뀐 내용도 놓치지 않도록 한 번은 다시 읽는다.
    const recentOwn = Date.now() - ops.lastOwnWriteAt < 2500;
    ops.refreshTimer = setTimeout(opsLiveRefresh, recentOwn ? 2700 : 700);
  }
  async function opsLiveRefresh() {
    if (appMode !== 'ops' || !ops.user) return;
    try { await opsLoadAll(); } catch (e) { return; }
    if (document.getElementById('opsLoginForm')) return;
    const ae = document.activeElement;
    const root = document.getElementById('opsRoot');
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && root && root.contains(ae)) return;
    renderOps();
  }
  async function opsReload() {
    try { await opsLoadAll(); } catch (e) { console.warn(e); }
    if (appMode === 'ops' && !document.getElementById('opsLoginForm')) renderOps();
  }

  function renderOps() {
    const root = document.getElementById('opsRoot');
    if (!root) return;
    const st = ops.stats || {};
    const openCount = (Number(st.open_tickets) || 0) + (Number(st.in_progress_tickets) || 0);
    root.innerHTML = '<div class="ops-shell">' +
      '<header class="ops-top">' +
        '<div class="ops-brand"><span class="ops-logo">🛠️</span><div><b>빌라매니저 운영자 콘솔</b><small>판매 · 운영 · 고객지원 총괄</small></div></div>' +
        '<div class="ops-top-right">' +
          '<span class="ops-user">👤 ' + esc(ops.email || '') + '</span>' +
          '<a class="btn sm" href="?" target="_blank" rel="noopener">업체 화면 보기 ↗</a>' +
          '<button type="button" class="btn sm danger-ghost" id="opsLogoutBtn">로그아웃</button>' +
        '</div>' +
      '</header>' +
      '<nav class="ops-tabs">' +
        '<button type="button" data-ops-tab="overview" class="' + (ops.tab === 'overview' ? 'active' : '') + '">📊 운영 현황</button>' +
        '<button type="button" data-ops-tab="companies" class="' + (ops.tab === 'companies' ? 'active' : '') + '">🏢 업체별 관리 <span class="ops-tab-count">' + ops.companies.length + '</span></button>' +
        '<button type="button" data-ops-tab="tickets" class="' + (ops.tab === 'tickets' ? 'active' : '') + '">💬 문의 · 원격지원 처리함 <span class="ops-tab-count">' + openCount + '</span></button>' +
        '<button type="button" data-ops-tab="notices" class="' + (ops.tab === 'notices' ? 'active' : '') + '">📢 전체 공지 관리 <span class="ops-tab-count">' + ops.notices.length + '</span></button>' +
      '</nav>' +
      '<main class="ops-main">' + opsTabHtml() + '</main>' +
    '</div>';
    if (ops.tab === 'companies') opsUpdateCoCount();
  }

  function opsTabHtml() {
    if (ops.tab === 'companies') return opsCompaniesHtml();
    if (ops.tab === 'tickets') return opsTicketsHtml();
    if (ops.tab === 'notices') return opsNoticesHtml();
    return opsOverviewHtml();
  }

  function opsOverviewHtml() {
    const st = ops.stats || {};
    const n = function (v) { return Number(v) || 0; };
    const openAll = n(st.open_tickets) + n(st.in_progress_tickets);
    const recent = (ops.tickets || []).slice(0, 5);
    const remoteCos = (ops.companies || []).filter(function (c) { return c.remote_support_enabled; });
    const coName = function (id) { const c = (ops.companies || []).find(function (x) { return x.id === id; }); return c ? c.name : '-'; };
    return '<div class="kpi-grid">' +
        '<div class="kpi"><div class="kpi-top"><span class="kpi-label">총 가입 업체</span><span class="kpi-ico navy">🏢</span></div><div class="kpi-value">' + n(st.total_companies) + '<small>곳</small></div><div class="kpi-sub">원격지원 허용 ' + n(st.remote_enabled) + '곳</div></div>' +
        '<div class="kpi"><div class="kpi-top"><span class="kpi-label">이용중 업체</span><span class="kpi-ico green">✓</span></div><div class="kpi-value green">' + n(st.active_companies) + '<small>곳</small></div><div class="kpi-sub">유료 요금제 ' + n(st.paid_companies) + '곳</div></div>' +
        '<div class="kpi"><div class="kpi-top"><span class="kpi-label">체험 업체</span><span class="kpi-ico blue">🧪</span></div><div class="kpi-value">' + n(st.trial_companies) + '<small>곳</small></div><div class="kpi-sub">체험판 요금제</div></div>' +
        '<div class="kpi"><div class="kpi-top"><span class="kpi-label">정지 · 만료 업체</span><span class="kpi-ico red">⏸</span></div><div class="kpi-value red">' + (n(st.suspended_companies) + n(st.expired_companies)) + '<small>곳</small></div><div class="kpi-sub">일시정지 ' + n(st.suspended_companies) + ' · 만료 ' + n(st.expired_companies) + '</div></div>' +
        '<div class="kpi"><div class="kpi-top"><span class="kpi-label">총 관리 세대수</span><span class="kpi-ico navy">🏠</span></div><div class="kpi-value">' + n(st.total_units) + '<small>세대</small></div><div class="kpi-sub">고지서 ' + n(st.total_bills) + '건</div></div>' +
        '<div class="kpi"><div class="kpi-top"><span class="kpi-label">미처리 문의</span><span class="kpi-ico red">💬</span></div><div class="kpi-value' + (openAll ? ' red' : '') + '">' + openAll + '<small>건</small></div><div class="kpi-sub">대기중 ' + n(st.open_tickets) + ' · 처리중 ' + n(st.in_progress_tickets) + ' · 완료 ' + n(st.resolved_tickets) + '</div></div>' +
      '</div>' +
      '<div class="dash-grid">' +
        '<div class="dash-col"><div class="card"><div class="card-head"><div><h3>최근 접수 문의</h3><p class="sub">최신 5건 · 클릭하면 문의 처리함에서 열립니다.</p></div><button type="button" class="btn sm" data-ops-tab="tickets">문의 처리함 →</button></div>' +
          (recent.length ? '<div class="ops-mini-list">' + recent.map(function (t) {
            return '<div class="ops-mini-row" data-ops-ticket-open="' + esc(t.id) + '"><span class="badge ' + (TICKET_STATUS_CLASS[t.status] || 'gray') + '">' + esc(TICKET_STATUS_LABEL[t.status] || t.status) + '</span><span class="mr-title">' + esc(t.title || '') + '</span><span class="mr-co">' + esc(coName(t.company_id)) + ' · ' + esc(kstYmd(t.created_at)) + '</span></div>';
          }).join('') + '</div>' : '<div class="empty-inline">접수된 문의가 없습니다.</div>') +
        '</div></div>' +
        '<div class="dash-col"><div class="card"><div class="card-head"><div><h3>원격지원 허용 중인 업체</h3><p class="sub">업체가 스스로 허용한 업체만 운영자가 데이터에 접근할 수 있습니다.</p></div><span class="pill purple">' + remoteCos.length + '곳</span></div>' +
          (remoteCos.length ? '<div class="ops-mini-list">' + remoteCos.map(function (c) {
            return '<div class="ops-mini-row"><span class="mr-title">' + esc(c.name || '') + '</span><span class="mr-co">' + (Number(c.unit_count) || 0) + '세대</span><button type="button" class="btn sm primary" data-ops-remote="' + esc(c.id) + '">🛠️ 원격지원 접속</button></div>';
          }).join('') + '</div>' : '<div class="empty-inline">현재 원격지원을 허용한 업체가 없습니다.</div>') +
        '</div></div>' +
      '</div>';
  }

  function opsFilteredCompanies() {
    const q = String(ops.companySearch || '').trim().toLowerCase();
    return (ops.companies || []).filter(function (c) {
      const f = ops.companyFilter;
      if (f === 'remote' && !c.remote_support_enabled) return false;
      if ((f === 'active' || f === 'suspended' || f === 'expired') && c.status !== f) return false;
      if (f === 'trial' && c.plan !== 'trial') return false;
      if (!q) return true;
      return String(c.name || '').toLowerCase().indexOf(q) >= 0 || String(c.invite_code || '').toLowerCase().indexOf(q) >= 0 || String(c.owner_email || '').toLowerCase().indexOf(q) >= 0;
    });
  }

  function opsCompanyRowsHtml() {
    const list = opsFilteredCompanies();
    if (!list.length) return '<div class="empty-inline">조건에 맞는 업체가 없습니다.</div>';
    return list.map(function (c) {
      const st = c.status || 'active';
      const plan = c.plan || 'trial';
      const stCls = st === 'active' ? 'green' : st === 'suspended' ? 'amber' : 'red';
      const expYmd = kstYmd(c.expires_at);
      const dd = expYmd ? daysBetween(todayYMD(), expYmd) : null;
      const ddTxt = dd == null ? '' : dd > 0 ? ' (D-' + dd + ')' : dd === 0 ? ' (D-DAY)' : ' (' + (-dd) + '일 경과)';
      const opt = function (val, label) { return '<option value="' + val + '"' + (plan === val ? ' selected' : '') + '>' + label + '</option>'; };
      const optS = function (val, label) { return '<option value="' + val + '"' + (st === val ? ' selected' : '') + '>' + label + '</option>'; };
      return '<div class="ops-co-card" data-cid="' + esc(c.id) + '">' +
        '<div class="ops-co-head"><div>' +
          '<div class="ops-co-name"><b>' + esc(c.name || '(이름 없음)') + '</b>' +
            '<span class="badge ' + stCls + '">' + esc(COMPANY_STATUS_LABEL[st] || st) + '</span>' +
            '<span class="pill blue">' + esc(PLAN_LABEL[plan] || plan) + '</span>' +
            (c.remote_support_enabled ? '<span class="badge purple">🛠️ 원격지원 허용 중</span>' : '<span class="badge gray">원격지원 꺼짐</span>') +
          '</div>' +
          '<div class="ops-co-meta">초대코드 <b>' + esc(c.invite_code || '') + '</b> · 대표 ' + esc(c.owner_email || '-') + ' · 가입 ' + esc(kstYmd(c.created_at)) + ' · 만료 ' + esc(expYmd || '-') + esc(ddTxt) + '</div>' +
        '</div></div>' +
        '<div class="ops-co-stats">' +
          '<div><span>관리 세대</span><b>' + (Number(c.unit_count) || 0) + '세대</b></div>' +
          '<div><span>건물</span><b>' + (Number(c.building_count) || 0) + '동</b></div>' +
          '<div><span>고지서</span><b>' + (Number(c.bill_count) || 0) + '건</b></div>' +
          '<div><span>계정</span><b>' + (Number(c.member_count) || 0) + '명</b></div>' +
          '<div><span>미처리 문의</span><b>' + (Number(c.open_ticket_count) || 0) + '건</b></div>' +
        '</div>' +
        '<div class="ops-co-controls">' +
          '<label class="ops-f"><span>요금제</span><select class="input" data-ops-plan="' + esc(c.id) + '">' + opt('trial', '체험판') + opt('lite', '라이트') + opt('pro', '프로') + opt('enterprise', '엔터프라이즈') + '</select></label>' +
          '<label class="ops-f"><span>이용 상태</span><select class="input" data-ops-status="' + esc(c.id) + '">' + optS('active', '이용중') + optS('suspended', '일시정지') + optS('expired', '기간 만료') + '</select></label>' +
          '<label class="ops-f"><span>이용 만료일</span><input type="date" class="input" data-ops-expires="' + esc(c.id) + '" value="' + esc(expYmd) + '"></label>' +
          '<label class="ops-f"><span>업체 연락처</span><input class="input" data-ops-phone="' + esc(c.id) + '" value="' + esc(c.contact_phone || c.phone || '') + '" placeholder="연락처"></label>' +
          '<label class="ops-f ops-memo"><span>운영자 메모</span><input class="input" data-ops-memo="' + esc(c.id) + '" value="' + esc(c.admin_memo || '') + '" placeholder="예: 체험 3일 남음 · 전화 상담함"></label>' +
          '<button type="button" class="btn sm" data-ops-save="' + esc(c.id) + '">💾 메모·연락처 저장</button>' +
          '<button type="button" class="btn sm' + (c.remote_support_enabled ? ' primary' : '') + '" data-ops-remote="' + esc(c.id) + '"' + (c.remote_support_enabled ? '' : ' disabled title="업체가 원격지원을 허용해야 접속할 수 있습니다"') + '>🛠️ 원격지원 접속</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function opsUpdateCoCount() {
    const c = document.getElementById('opsCoCount');
    if (c) c.textContent = opsFilteredCompanies().length + ' / ' + (ops.companies || []).length + '개 업체';
  }
  function opsRenderCompanyList() {
    const box = document.getElementById('opsCoList');
    if (!box) return;
    box.innerHTML = opsCompanyRowsHtml();
    opsUpdateCoCount();
  }

  function opsCompaniesHtml() {
    return '<div class="ops-toolbar">' +
      '<input id="opsCoSearch" class="input" placeholder="업체명 · 초대코드 · 대표 이메일 검색" value="' + esc(ops.companySearch) + '">' +
      '<select id="opsCoFilter" class="input" style="max-width:180px">' +
        [['all', '전체 상태'], ['active', '이용중'], ['suspended', '일시정지'], ['expired', '기간 만료'], ['trial', '체험 요금제'], ['remote', '원격지원 허용']].map(function (x) {
          return '<option value="' + x[0] + '"' + (ops.companyFilter === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') +
      '</select>' +
      '<span class="muted small" id="opsCoCount"></span>' +
    '</div>' +
    '<div class="ops-co-list" id="opsCoList">' + opsCompanyRowsHtml() + '</div>';
  }

  function opsTicketsHtml() {
    const all = ops.tickets || [];
    const f = ops.ticketFilter;
    const list = all.filter(function (t) { return f === 'all' || t.status === f; });
    if (ops.editingTicketId && !all.some(function (t) { return t.id === ops.editingTicketId; })) ops.editingTicketId = null;
    const sel = all.find(function (t) { return t.id === ops.editingTicketId; }) || null;
    const coName = function (id) { const c = (ops.companies || []).find(function (x) { return x.id === id; }); return c ? c.name : '-'; };
    const counts = { all: all.length, open: 0, in_progress: 0, resolved: 0 };
    all.forEach(function (t) { if (counts[t.status] != null) counts[t.status] += 1; });
    const fb = function (v, label) { return '<button type="button" data-ops-tfilter="' + v + '" class="' + (f === v ? 'active' : '') + '">' + label + ' (' + (counts[v] || 0) + ')</button>'; };
    const listHtml = list.length ? list.map(function (t) {
      return '<div class="ops-ticket-card' + (sel && sel.id === t.id ? ' selected' : '') + '" data-ops-ticket="' + esc(t.id) + '">' +
        '<div class="ticket-top"><span class="badge ' + (TICKET_STATUS_CLASS[t.status] || 'gray') + '">' + esc(TICKET_STATUS_LABEL[t.status] || t.status) + '</span>' +
        '<span class="pill gray">' + esc(TICKET_CATEGORY_LABEL[t.category] || t.category || '') + '</span>' +
        '<span class="ticket-date">' + esc(kstDateTime(t.created_at)) + '</span></div>' +
        '<div class="ot-title">' + esc(t.title || '') + '</div>' +
        '<div class="ot-meta"><span>🏢 ' + esc(coName(t.company_id)) + '</span>' + (t.contact_email ? '<span>✉️ ' + esc(t.contact_email) + '</span>' : '') + (t.admin_reply ? '<span>💬 답변 등록됨</span>' : '') + '</div>' +
      '</div>';
    }).join('') : '<div class="empty-inline">해당 상태의 문의가 없습니다.</div>';

    let detail = '<div class="card ops-detail"><div class="empty-inline">왼쪽 목록에서 문의를 선택하면 내용 확인과 답변을 할 수 있습니다.</div></div>';
    if (sel) {
      const opt = function (val, label) { return '<option value="' + val + '"' + (sel.status === val ? ' selected' : '') + '>' + label + '</option>'; };
      detail = '<div class="card ops-detail">' +
        '<div class="card-head"><div><span class="badge ' + (TICKET_STATUS_CLASS[sel.status] || 'gray') + '">' + esc(TICKET_STATUS_LABEL[sel.status] || sel.status) + '</span> <span class="pill gray">' + esc(TICKET_CATEGORY_LABEL[sel.category] || sel.category || '') + '</span>' +
          '<h3>' + esc(sel.title || '') + '</h3>' +
          '<p class="sub">🏢 ' + esc(coName(sel.company_id)) + (sel.contact_email ? ' · ✉️ ' + esc(sel.contact_email) : '') + ' · 접수 ' + esc(kstDateTime(sel.created_at)) + '</p></div></div>' +
        '<div class="ops-msg">' + esc(sel.message || '') + '</div>' +
        '<div class="ops-reply-form">' +
          '<label class="ops-f"><span>처리 상태</span><select id="opsTicketStatus" class="input" style="max-width:220px">' + opt('open', '대기중') + opt('in_progress', '처리중') + opt('resolved', '완료') + '</select></label>' +
          '<label class="ops-f"><span>운영자 답변</span><textarea id="opsTicketReply" class="input" rows="5" placeholder="업체 고객센터 화면에 바로 표시되는 답변을 입력하세요.">' + esc(sel.admin_reply || '') + '</textarea></label>' +
          '<div class="btn-row">' +
            '<button type="button" class="btn primary" data-ops-ticket-save="' + esc(sel.id) + '">💾 답변 · 상태 저장</button>' +
            (sel.status !== 'resolved' ? '<button type="button" class="btn" data-ops-ticket-resolve="' + esc(sel.id) + '">✅ 완료 처리</button>' : '') +
          '</div>' +
          (sel.replied_at ? '<p class="small muted">마지막 답변 ' + esc(kstDateTime(sel.replied_at)) + '</p>' : '') +
        '</div>' +
      '</div>';
    }
    return '<div class="ops-toolbar"><div class="ops-filter-btns">' + fb('all', '전체') + fb('open', '대기중') + fb('in_progress', '처리중') + fb('resolved', '완료') + '</div></div>' +
      '<div class="ops-ticket-grid"><div class="ops-ticket-list">' + listHtml + '</div><div>' + detail + '</div></div>';
  }

  function opsNoticesHtml() {
    const list = ops.notices || [];
    return '<div class="card ops-purple">' +
      '<h3>📢 새 전체 공지 등록</h3>' +
      '<p class="sub">활성화된 공지는 모든 업체의 대시보드 상단에 실시간으로 표시됩니다.</p>' +
      '<div class="form-grid" style="margin-top:12px">' +
        '<label class="form-field"><span>제목 *</span><input id="opsNoticeTitle" class="input" placeholder="예: 12월 25일 서버 점검 안내"></label>' +
        '<label class="form-field"><span>유형</span><select id="opsNoticeLevel" class="input"><option value="info">📢 안내 (info)</option><option value="warning">⚠️ 중요 경고 (warning)</option></select></label>' +
        '<label class="form-field span2"><span>내용</span><textarea id="opsNoticeContent" class="input" rows="3" placeholder="공지 내용을 입력하세요."></textarea></label>' +
        '<label class="check" style="grid-column:1/-1"><input type="checkbox" id="opsNoticeActive" checked> 등록 즉시 활성화 (업체 화면에 표시)</label>' +
      '</div>' +
      '<div class="form-actions"><button type="button" class="btn primary" id="opsNoticeCreateBtn">📢 공지 등록</button></div>' +
    '</div>' +
    '<div class="card" style="margin-top:16px"><div class="card-head"><div><h3>전체 공지 목록</h3><p class="sub">총 ' + list.length + '건 · 활성 공지 ' + list.filter(function (n) { return n.is_active; }).length + '건</p></div></div>' +
      (list.length ? list.map(function (n) {
        return '<div class="ops-notice-item' + (n.is_active ? '' : ' off') + '">' +
          '<div class="on-head">' +
            '<span class="badge ' + (n.level === 'warning' ? 'amber' : 'blue') + '">' + (n.level === 'warning' ? '⚠️ 중요' : '📢 안내') + '</span>' +
            '<span class="badge ' + (n.is_active ? 'green' : 'gray') + '">' + (n.is_active ? '활성' : '비활성') + '</span>' +
            '<span class="on-title">' + esc(n.title || '') + '</span>' +
            '<span class="ticket-date" style="margin-left:auto">' + esc(kstDateTime(n.created_at)) + '</span>' +
          '</div>' +
          (n.content ? '<p>' + esc(n.content) + '</p>' : '') +
          '<div class="on-actions">' +
            '<button type="button" class="btn sm" data-ops-notice-toggle="' + esc(n.id) + '">' + (n.is_active ? '⏸ 비활성화' : '▶ 활성화') + '</button>' +
            '<button type="button" class="btn sm danger-ghost" data-ops-notice-del="' + esc(n.id) + '">🗑 삭제</button>' +
          '</div>' +
        '</div>';
      }).join('') : '<div class="empty-inline">등록된 공지가 없습니다.</div>') +
    '</div>';
  }

  function opsFindCompany(cid) { return (ops.companies || []).find(function (c) { return c.id === cid; }) || null; }

  async function onOpsClick(e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-ops-tab],[data-ops-ticket],[data-ops-ticket-open],[data-ops-tfilter],[data-ops-remote],[data-ops-save],[data-ops-ticket-save],[data-ops-ticket-resolve],[data-ops-notice-toggle],[data-ops-notice-del],#opsLogoutBtn,#opsNoticeCreateBtn') : null;
    if (!el) return;
    if (el.id === 'opsLogoutBtn') { opsLogout(); return; }
    if (el.id === 'opsNoticeCreateBtn') { opsCreateNotice(); return; }
    if (el.dataset.opsTab) { ops.tab = el.dataset.opsTab; if (ops.tab === 'tickets' && !ops.editingTicketId && ops.tickets.length) ops.editingTicketId = ops.tickets[0].id; renderOps(); opsReload(); return; }
    if (el.dataset.opsTicketOpen) { ops.tab = 'tickets'; ops.ticketFilter = 'all'; ops.editingTicketId = el.dataset.opsTicketOpen; renderOps(); return; }
    if (el.dataset.opsTicket) { ops.editingTicketId = el.dataset.opsTicket; renderOps(); return; }
    if (el.dataset.opsTfilter) { ops.ticketFilter = el.dataset.opsTfilter; renderOps(); return; }
    if (el.dataset.opsRemote) { enterRemoteSupport(el.dataset.opsRemote); return; }
    if (el.dataset.opsSave) { opsSaveCompanyMeta(el.dataset.opsSave); return; }
    if (el.dataset.opsTicketSave) { opsSaveTicket(el.dataset.opsTicketSave, null); return; }
    if (el.dataset.opsTicketResolve) { opsSaveTicket(el.dataset.opsTicketResolve, 'resolved'); return; }
    if (el.dataset.opsNoticeToggle) { opsToggleNotice(el.dataset.opsNoticeToggle); return; }
    if (el.dataset.opsNoticeDel) { opsDeleteNotice(el.dataset.opsNoticeDel); return; }
  }

  async function onOpsChange(e) {
    const el = e.target;
    if (!el || !el.dataset) return;
    if (el.id === 'opsCoFilter') { ops.companyFilter = el.value; opsRenderCompanyList(); return; }
    if (el.dataset.opsPlan) { await adminUpdateCompany(el.dataset.opsPlan, { p_plan: el.value }); return; }
    if (el.dataset.opsStatus) { await adminUpdateCompany(el.dataset.opsStatus, { p_status: el.value }); return; }
    if (el.dataset.opsExpires) {
      const v = String(el.value || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number(v.slice(0, 4)) < 2000) { showToast('만료일을 올바르게 선택해 주세요.', 'error'); await opsReload(); return; }
      const iso = new Date(v + 'T23:59:59+09:00').toISOString();
      await adminUpdateCompany(el.dataset.opsExpires, { p_expires_at: iso });
      return;
    }
  }

  function onOpsInput(e) {
    const el = e.target;
    if (el && el.id === 'opsCoSearch') { ops.companySearch = el.value; opsRenderCompanyList(); }
  }

  async function adminUpdateCompany(cid, patch) {
    const payload = Object.assign({ p_company_id: cid }, patch);
    ops.lastOwnWriteAt = Date.now();
    const r = await sb.rpc('admin_update_company', payload);
    if (r.error) { console.error(r.error); showToast('저장 실패: ' + (r.error.message || r.error), 'error'); await opsReload(); return null; }
    showToast('저장했습니다. 즉시 반영됩니다.', 'success');
    await opsReload();
    return r.data;
  }

  async function opsSaveCompanyMeta(cid) {
    const memoEl = document.querySelector('[data-ops-memo="' + cid + '"]');
    const phoneEl = document.querySelector('[data-ops-phone="' + cid + '"]');
    await adminUpdateCompany(cid, {
      p_admin_memo: memoEl ? memoEl.value.trim() : '',
      p_contact_phone: phoneEl ? phoneEl.value.trim() : ''
    });
  }

  async function opsSaveTicket(id, forceStatus) {
    const t = (ops.tickets || []).find(function (x) { return x.id === id; });
    ops.lastOwnWriteAt = Date.now();
    if (!t) return;
    const stEl = document.getElementById('opsTicketStatus');
    const rpEl = document.getElementById('opsTicketReply');
    const reply = rpEl ? rpEl.value.trim() : (t.admin_reply || '');
    const status = forceStatus || (stEl ? stEl.value : t.status);
    const patch = { status: status, admin_reply: reply || null };
    if (reply && (reply !== (t.admin_reply || '') || !t.replied_at)) patch.replied_at = new Date().toISOString();
    const r = await sb.from('support_tickets').update(patch).eq('id', id).select('*').single();
    if (r.error) { console.error(r.error); showToast('문의 저장 실패: ' + (r.error.message || r.error), 'error'); return; }
    showToast(forceStatus === 'resolved' ? '문의를 완료 처리했습니다.' : '답변과 상태를 저장했습니다.', 'success');
    await opsReload();
  }

  async function opsCreateNotice() {
    const titleEl = document.getElementById('opsNoticeTitle');
    ops.lastOwnWriteAt = Date.now();
    const contentEl = document.getElementById('opsNoticeContent');
    const levelEl = document.getElementById('opsNoticeLevel');
    const activeEl = document.getElementById('opsNoticeActive');
    const title = titleEl ? titleEl.value.trim() : '';
    const content = contentEl ? contentEl.value.trim() : '';
    if (!title) { showToast('공지 제목을 입력해 주세요.', 'error'); if (titleEl) titleEl.focus(); return; }
    const r = await sb.from('system_notices').insert({
      title: title, content: content, level: levelEl && levelEl.value === 'warning' ? 'warning' : 'info',
      is_active: activeEl ? !!activeEl.checked : true
    }).select('*').single();
    if (r.error) { console.error(r.error); showToast('공지 등록 실패: ' + (r.error.message || r.error), 'error'); return; }
    showToast('전체 공지를 등록했습니다. 활성 공지는 업체 대시보드 상단에 표시됩니다.', 'success');
    await opsReload();
  }

  async function opsToggleNotice(id) {
    const n = (ops.notices || []).find(function (x) { return x.id === id; });
    ops.lastOwnWriteAt = Date.now();
    if (!n) return;
    const r = await sb.from('system_notices').update({ is_active: !n.is_active }).eq('id', id);
    if (r.error) { showToast('변경 실패: ' + (r.error.message || r.error), 'error'); return; }
    showToast(!n.is_active ? '공지를 활성화했습니다.' : '공지를 비활성화했습니다.', 'success');
    await opsReload();
  }

  async function opsDeleteNotice(id) {
    ops.lastOwnWriteAt = Date.now();
    const ok = await confirmModal({ title: '공지 삭제', message: '이 전체 공지를 삭제할까요? 되돌릴 수 없습니다.', okText: '삭제', danger: true });
    if (!ok) return;
    const r = await sb.from('system_notices').delete().eq('id', id);
    if (r.error) { showToast('삭제 실패: ' + (r.error.message || r.error), 'error'); return; }
    showToast('공지를 삭제했습니다.', 'success');
    await opsReload();
  }

  async function opsLogout() {
    opsUnsubscribe();
    ops.user = null; ops.email = ''; ops.stats = null; ops.companies = []; ops.tickets = []; ops.notices = [];
    if (sb) { try { await sb.auth.signOut(); } catch (e) { /* noop */ } }
    showOpsLogin('');
  }

  /* ---------- 원격지원 모드 (운영자 콘솔 → 업체 화면) ---------- */
  async function enterRemoteSupport(cid) {
    const c = opsFindCompany(cid);
    if (!c) return;
    if (!c.remote_support_enabled) { showToast('이 업체는 원격지원을 허용하지 않았습니다. 업체가 고객센터에서 허용해야 접속할 수 있습니다.', 'error'); return; }
    appMode = 'cloud';
    cloud.remoteAsAdmin = true;
    cloud.user = ops.user;
    cloud.email = ops.email;
    cloud.companyId = cid;
    cloud.company = null;
    cloud.role = 'operator';
    cloud.memberships = [];
    cloud.ready = false;
    cloud.lastSynced = null;
    opsUnsubscribe();
    const opsR = document.getElementById('opsRoot');
    if (opsR) opsR.hidden = true;
    const lr = document.getElementById('landingRoot');
    if (lr) lr.hidden = true;
    const admin = document.getElementById('adminRoot');
    admin.hidden = false;
    initAdminUI();
    const view = document.getElementById('view');
    if (view) view.innerHTML = '<div class="card cloud-loading"><div class="spinner"></div><b>🛠️ 원격지원으로 업체 데이터를 불러오는 중…</b><span>' + esc(c.name || '') + '</span></div>';
    try {
      await cloudPullAll({ initial: true });
    } catch (err) {
      console.error('원격지원 데이터 불러오기 실패', err);
      showToast('원격지원 접속 실패: ' + ((err && err.message) || err), 'error');
      await opsReturnToConsole();
      return;
    }
    cloud.ready = true;
    await loadActiveNotices();
    await loadSupportTickets();
    resetUiForState();
    updateModeChrome();
    cloudSubscribe();
    render();
    showToast('🛠️ 원격지원 모드로 ' + (c.name || '업체') + ' 화면에 접속했습니다.', 'success');
  }

  async function opsReturnToConsole() {
    cloudUnsubscribe();
    cloud.ready = false;
    cloud.remoteAsAdmin = false;
    cloud.companyId = null; cloud.company = null; cloud.lastSynced = null; cloud.status = 'idle';
    state = null;
    const admin = document.getElementById('adminRoot');
    if (admin) admin.hidden = true;
    const rb = document.getElementById('remoteBanner');
    if (rb) { rb.hidden = true; rb.innerHTML = ''; }
    appMode = 'ops';
    const opsR = document.getElementById('opsRoot');
    if (opsR) opsR.hidden = false;
    try { await opsLoadAll(); } catch (e) { console.warn(e); }
    opsSubscribe();
    renderOps();
  }
  async function exitRemoteSupport() { await opsReturnToConsole(); }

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
      '<div class="tenant-actions"><button type="button" class="btn ghost block" id="tenantPrintBtn">🖨 은행 납부용 큰 글씨 인쇄 · PDF로 저장</button></div>' +
      '<p class="tenant-foot-note">' + esc(payload.co || '') + '에서 발송한 모바일 고지서입니다.<br>문의 전화 ' + esc(payload.tel || '-') + '</p>' +
    '</div>';
    const btn = document.getElementById('tenantPrintBtn');
    if (btn) btn.addEventListener('click', function () { printBillHTML(payload, location.href); });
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
        if (ui.tenantBuilding !== el.dataset.building) ui.tenantSelected = {};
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
      case 'delete-selected-tenants':
        askDeleteSelectedTenants();
        break;
      case 'clear-tenant-selection':
        ui.tenantSelected = {};
        syncTenantSelectionUi();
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
      case 'send-one':
        openSendModal([el.dataset.tid]);
        break;
      case 'bill-select-unsent': {
        const rows = billingRows(ui.billYm, ui.billBuilding);
        ui.billSelected = {};
        let n = 0;
        rows.forEach(function (r) {
          const s = sendStatusOf(ui.billYm, r.tenant.id);
          if (s === 'unsent' || s === 'fail') { ui.billSelected[r.tenant.id] = true; n += 1; }
        });
        syncBillSelectionUi();
        showToast(n ? '미발송 ' + n + '세대를 선택했습니다.' : '미발송 세대가 없습니다.');
        break;
      }
      case 'bill-clear-selection':
        ui.billSelected = {};
        syncBillSelectionUi();
        break;
      case 'open-send-modal': {
        const ids = billingRows(ui.billYm, ui.billBuilding).filter(function (r) { return ui.billSelected[r.tenant.id]; }).map(function (r) { return r.tenant.id; });
        if (!ids.length) { showToast('발송할 세대를 먼저 선택해 주세요.', 'error'); break; }
        openSendModal(ids);
        break;
      }
      case 'save-send-config':
        saveSendConfigFromUi();
        break;
      case 'clear-send-keys':
        askClearSendKeys();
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
      case 'copy-invite': {
        const code = (state.meta && state.meta.inviteCode) || '';
        if (!code) { showToast('초대 코드를 불러오지 못했습니다.', 'error'); break; }
        copyText(code, '직원 초대 코드가 복사되었습니다: ' + code);
        break;
      }
      case 'sync-now':
        cloudSyncNow().then(function () {
          if (cloud.status === 'synced') showToast('☁️ 동기화 완료', 'success');
        });
        break;
      case 'open-switch':
        openCompanySwitchModal();
        break;
      case 'cloud-logout':
        cloudLogout();
        break;
      case 'do-import':
        performImport();
        break;
      case 'clear-import':
        importState = null;
        if (ui.excelImportSrc === 'paste') { ui.excelPasteText = ''; renderExcelTab(); }
        else renderImportPanel();
        break;
      case 'import-src':
        ui.excelImportSrc = el.dataset.src === 'paste' ? 'paste' : 'file';
        renderExcelTab();
        break;
      case 'paste-parse':
        parsePastedImport();
        break;
      case 'paste-clear':
        ui.excelPasteText = '';
        importState = null;
        renderExcelTab();
        break;
      case 'import-select-sheet':
        if (importState && el.dataset.sid) {
          importState.activeId = el.dataset.sid;
          renderImportPanel();
        }
        break;
      case 'bill-import-select-sheet':
        if (billImportState && el.dataset.sid) {
          billImportState.activeId = el.dataset.sid;
          renderBillImportPanel();
        }
        break;
      case 'excel-tab':
        ui.excelTab = el.dataset.xtab === 'bills' ? 'bills' : 'tenants';
        renderExcelTab();
        break;
      case 'download-bill-template':
        downloadBillTemplate();
        break;
      case 'do-bill-import':
        performBillImport();
        break;
      case 'clear-bill-import':
        billImportState = null;
        renderBillImportPanel();
        break;
      case 'open-ocr':
        openOcrModal();
        break;
      case 'toggle-remote':
        toggleRemoteSupport();
        break;
      case 'submit-ticket':
        submitSupportTicket();
        break;
      case 'go-cloud-login':
        goLanding();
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
    if (el.matches('[data-usage-field]')) {
      const tid = el.dataset.tid, field = el.dataset.usageField;
      const bill = getBill(ui.billYm, tid);
      if (!bill) return;
      const v = usageVal(el.value);
      if (field === 'water') bill.waterUsage = v;
      else if (field === 'electric') bill.elecUsage = v;
      el.value = v == null ? '' : v;
      save();
      refreshBillingRow(tid);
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
    if (el.matches('[data-bill-check]')) {
      const id = el.dataset.id;
      if (!id) return;
      if (el.checked) ui.billSelected[id] = true; else delete ui.billSelected[id];
      syncBillSelectionUi();
      return;
    }
    if (el.matches('[data-bill-select-all]')) {
      const rows = billingRows(ui.billYm, ui.billBuilding);
      if (el.checked) rows.forEach(function (r) { ui.billSelected[r.tenant.id] = true; });
      else ui.billSelected = {};
      syncBillSelectionUi();
      return;
    }
    if (el.id === 'billYm') {
      ui.billSelected = {};
      ui.billYm = el.value || currentYm();
      render();
      return;
    }
    if (el.id === 'billBuilding') {
      ui.billSelected = {};
      ui.billBuilding = el.value || 'all';
      render();
      return;
    }
    if (el.id === 'showMoved') {
      ui.tenantShowMoved = !!el.checked;
      updateTenantTable();
      return;
    }
    if (el.matches('[data-tenant-check]')) {
      const id = el.dataset.id;
      if (!id) return;
      if (el.checked) ui.tenantSelected[id] = true; else delete ui.tenantSelected[id];
      syncTenantSelectionUi();
      return;
    }
    if (el.matches('[data-tenant-select-all]')) {
      const list = tenantFilteredList();
      if (el.checked) list.forEach(function (t) { ui.tenantSelected[t.id] = true; });
      else list.forEach(function (t) { delete ui.tenantSelected[t.id]; });
      syncTenantSelectionUi();
      return;
    }
    if (el.id === 'importFile' || el.id === 'billImportFile') return; // change handled by direct listener
    if (el.id === 'restoreJsonFile') {
      const f = el.files && el.files[0];
      el.value = '';
      if (f) handleRestoreFile(f);
      return;
    }
    if (el.id === 'importSheet') {
      if (!importState) return;
      importState.activeId = el.value;
      renderImportPanel();
      return;
    }
    if (el.id === 'importDefaultBuilding') {
      const sh = activeImportSheet();
      if (!sh) return;
      sh.defaultBuilding = el.value.trim();
      renderImportPanel();
      return;
    }
    if (el.id === 'billImportSheet') {
      if (!billImportState) return;
      billImportState.activeId = el.value;
      renderBillImportPanel();
      return;
    }
    if (el.id === 'billImportDefaultBuilding') {
      const sh = activeBillImportSheet();
      if (!sh) return;
      sh.defaultBuilding = el.value.trim();
      renderBillImportPanel();
      return;
    }
    if (el.id === 'billImportDefaultYm') {
      const sh = activeBillImportSheet();
      if (!sh) return;
      sh.defaultYm = el.value.trim();
      renderBillImportPanel();
      return;
    }
    if (el.matches('[data-bmap-col]')) {
      const sh = activeBillImportSheet();
      if (!sh) return;
      const col = Number(el.dataset.bmapCol);
      const val = el.value;
      if (val) {
        sh.mapping = sh.mapping.map(function (f, i) { return (i !== col && f === val) ? '' : f; });
      }
      sh.mapping[col] = val;
      renderBillImportPanel();
      return;
    }
    if (el.name === 'billImportMode') {
      if (!billImportState) return;
      billImportState.mode = el.value === 'replace' ? 'replace' : 'merge';
      renderBillImportPanel();
      return;
    }
    if (el.matches('[data-map-col]')) {
      const sh = activeImportSheet();
      if (!sh) return;
      const col = Number(el.dataset.mapCol);
      const val = el.value;
      if (val) {
        // 같은 필드가 다른 열에 이미 매핑돼 있으면 해제
        sh.mapping = sh.mapping.map(function (f, i) { return (i !== col && f === val) ? '' : f; });
      }
      sh.mapping[col] = val;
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
    if (el.id === 'importPasteText') {
      ui.excelPasteText = el.value;
      return;
    }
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

  setInterval(function () {
    if (appMode === 'cloud' && ui.tab === 'dashboard') refreshActiveNotices();
  }, 12000);
  window.addEventListener('focus', function () {
    if (appMode === 'cloud' && ui.tab === 'dashboard') refreshActiveNotices();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && appMode === 'cloud' && ui.tab === 'dashboard') refreshActiveNotices();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
