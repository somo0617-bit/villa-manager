// ============================================================
// 빌라매니저 — 문자 · 카카오 알림톡 발송 Edge Function (연동 템플릿 · 미배포)
// ------------------------------------------------------------
// 앱(브라우저)은 이 함수에만 요청하고, 발송 대행사(솔라피/알리고) API 키는
// 가급적 아래 Edge Function 환경변수(Secrets)에 보관합니다.
// (업체 설정의 settings_meta key='send_config' 값도 서버에서 읽어 병합합니다.)
//
// [배포 절차 — 발송 대행사 가입 · 발신번호 사전등록 후]
//   1) supabase functions deploy send-bills --project-ref <project-ref>
//   2) supabase secrets set SOLAPI_API_KEY=... SOLAPI_API_SECRET=...
//        (또는 ALIGO_USER_ID=... ALIGO_API_KEY=...)
//   3) 업체 설정 > 📮 문자 · 알림톡 발송 연동 에서
//        발송 모드 = 실발송, Edge Function URL =
//        https://<project-ref>.supabase.co/functions/v1/send-bills
//
// [요청 본문]
//   { companyId, to, text, channel: 'alimtalk'|'lms'|'sms', agency,
//     senderNo, templateId, kakaoPfId, ym, room, name, building }
//   ※ API Key/Secret 은 요청 본문에 담지 않습니다.
// [응답]
//   성공: 200 { ok: true, provider, messageId }
//   실패: 502 { ok: false, error }
//
// ⚠️ 실제 발송 대행사 계약 후 각 대행사 API 스펙(템플릿 변수명 등)에 맞춰
//    검증·조정이 필요합니다. 시연 모드에서는 이 함수가 호출되지 않습니다.
// ============================================================

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json' }, CORS_HEADERS),
  });
}

function digits(v) {
  return String(v == null ? '' : v).replace(/[^\d]/g, '');
}

async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

async function hmacSha256Hex(key, message) {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
  return Array.from(new Uint8Array(sig)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

async function readCompanySendConfig(companyId) {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !serviceKey || !companyId) return null;
  try {
    const res = await fetch(url + '/rest/v1/settings_meta?company_id=eq.' + encodeURIComponent(companyId) + '&key=eq.send_config&select=value', {
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return (Array.isArray(rows) && rows[0] && rows[0].value) ? rows[0].value : null;
  } catch (e) {
    console.warn('send_config 조회 실패', String(e));
    return null;
  }
}

async function verifyUser(req) {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const auth = req.headers.get('Authorization') || '';
  if (!url || !auth) return null;
  try {
    const res = await fetch(url + '/auth/v1/user', { headers: { Authorization: auth, apikey: anon } });
    if (!res.ok) return null;
    const u = await res.json();
    return (u && u.id) ? u : null;
  } catch (e) {
    return null;
  }
}

async function isCompanyMember(companyId, userId) {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !serviceKey || !companyId || !userId) return false;
  try {
    const res = await fetch(url + '/rest/v1/company_members?company_id=eq.' + encodeURIComponent(companyId) + '&user_id=eq.' + encodeURIComponent(userId) + '&select=company_id', {
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey },
    });
    if (!res.ok) return false;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch (e) {
    return false;
  }
}

function resolveSendSettings(payload, dbCfg) {
  const cfg = Object.assign({}, dbCfg || {}, payload || {});
  const agency = cfg.agency === 'aligo' ? 'aligo' : 'solapi';
  return {
    agency: agency,
    senderNo: digits(cfg.senderNo),
    channel: (cfg.channel === 'lms' || cfg.channel === 'sms') ? cfg.channel : 'alimtalk',
    templateId: String(cfg.templateId || ''),
    kakaoPfId: String(cfg.kakaoPfId || ''),
    solapi: {
      apiKey: Deno.env.get('SOLAPI_API_KEY') || String(cfg.apiKey || ''),
      apiSecret: Deno.env.get('SOLAPI_API_SECRET') || String(cfg.apiSecret || ''),
    },
    aligo: {
      userId: Deno.env.get('ALIGO_USER_ID') || String(cfg.apiKey || ''),
      apiKey: Deno.env.get('ALIGO_API_KEY') || String(cfg.apiSecret || ''),
    },
  };
}

async function sendSolapi(settings, payload) {
  const apiKey = settings.solapi.apiKey;
  const apiSecret = settings.solapi.apiSecret;
  if (!apiKey || !apiSecret) throw new Error('Solapi API Key/Secret 이 설정되지 않았습니다.');

  const date = new Date().toISOString();
  const salt = crypto.randomUUID().replace(/-/g, '');
  const signature = await hmacSha256Hex(apiSecret, date + salt);
  const auth = 'HMAC-SHA256 apiKey=' + apiKey + ', date=' + date + ', salt=' + salt + ', signature=' + signature;

  const message = {
    to: digits(payload.to),
    from: settings.senderNo,
    text: String(payload.text || ''),
  };

  // 카카오 알림톡: 사전 승인된 템플릿 ID + 발신 프로필 ID(pfId)가 있으면 알림톡으로,
  // 없으면 아래 일반 문자(LMS/SMS)로 대체합니다. (실패 시 문자 대체: disableSms=false)
  if (settings.channel === 'alimtalk' && settings.templateId && settings.kakaoPfId) {
    message.kakaoOptions = {
      pfId: settings.kakaoPfId,
      templateId: settings.templateId,
      // ⚠️ 등록한 알림톡 템플릿의 변수명(#{이름} 등)에 맞게 조정하세요.
      variables: {
        '#{이름}': String(payload.name || ''),
        '#{호수}': String(payload.room || ''),
        '#{건물}': String(payload.building || ''),
        '#{내용}': String(payload.text || ''),
        '#{월}': String(payload.ym || ''),
      },
      disableSms: false,
    };
  } else {
    message.type = settings.channel === 'sms' ? 'SMS' : 'LMS';
    if (settings.channel !== 'sms') message.subject = '관리비 고지서';
  }

  const res = await fetch('https://api.solapi.com/messages/v4/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify({ message: message }),
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    throw new Error((data && (data.errorMessage || data.message || data.statusMessage)) || ('Solapi 오류 (' + res.status + ')'));
  }
  return {
    provider: 'solapi',
    messageId: (data && (data.messageId || data.groupId || (data.message && data.message.messageId))) || '',
  };
}

async function sendAligo(settings, payload) {
  const userId = settings.aligo.userId;
  const apiKey = settings.aligo.apiKey;
  if (!userId || !apiKey) throw new Error('Aligo User ID / API Key 가 설정되지 않았습니다.');

  if (settings.channel === 'alimtalk' && settings.templateId && settings.kakaoPfId) {
    const form = new URLSearchParams();
    form.set('apikey', apiKey);
    form.set('userid', userId);
    form.set('senderkey', settings.kakaoPfId);
    form.set('tpl_code', settings.templateId);
    form.set('sender', settings.senderNo);
    form.set('receiver_1', digits(payload.to));
    form.set('subject_1', '관리비 고지서');
    form.set('message_1', String(payload.text || ''));
    form.set('failover', 'N');
    const res = await fetch('https://kakaoapi.aligo.in/akv10/alimtalk/send/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || String(data.result_code) !== '1') {
      throw new Error((data && (data.message || data.msg)) || ('Aligo 알림톡 오류 (' + res.status + ')'));
    }
    return { provider: 'aligo', messageId: (data && data.info && data.info.mid) || '' };
  }

  const form = new URLSearchParams();
  form.set('key', apiKey);
  form.set('user_id', userId);
  form.set('sender', settings.senderNo);
  form.set('receiver', digits(payload.to));
  form.set('msg', String(payload.text || ''));
  form.set('msg_type', settings.channel === 'sms' ? 'SMS' : 'LMS');
  form.set('title', '관리비 고지서');
  form.set('testmode_yn', 'N');
  const res = await fetch('https://apis.aligo.in/send/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok || !data || String(data.result_code) !== '1') {
    throw new Error((data && (data.message || data.msg)) || ('Aligo 오류 (' + res.status + ')'));
  }
  return { provider: 'aligo', messageId: (data && (data.msg_id || data.message_id)) || '' };
}

serve(async function (req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405);

  try {
    const user = await verifyUser(req);
    if (!user) return json({ ok: false, error: '로그인이 필요합니다.' }, 401);

    let payload = null;
    try { payload = await req.json(); } catch (e) { payload = null; }
    if (!payload || typeof payload !== 'object') return json({ ok: false, error: '잘못된 요청입니다.' }, 400);

    const to = digits(payload.to);
    const text = String(payload.text || '');
    if (to.length < 9 || to.length > 11) return json({ ok: false, error: '수신번호가 올바르지 않습니다.' }, 400);
    if (!text.trim()) return json({ ok: false, error: '메시지 내용이 비어 있습니다.' }, 400);

    const dbCfg = await readCompanySendConfig(String(payload.companyId || ''));
    if (payload.companyId) {
      const member = await isCompanyMember(String(payload.companyId), user.id);
      if (!member) return json({ ok: false, error: '이 업체의 멤버가 아닙니다.' }, 403);
    }
    const settings = resolveSendSettings(payload, dbCfg);
    if (!settings.senderNo) return json({ ok: false, error: '발신번호가 설정되지 않았습니다.' }, 400);

    const result = settings.agency === 'aligo'
      ? await sendAligo(settings, payload)
      : await sendSolapi(settings, payload);

    return json({ ok: true, provider: result.provider, messageId: result.messageId || '' }, 200);
  } catch (err) {
    console.error('send-bills 실패:', String((err && err.message) || err));
    return json({ ok: false, error: String((err && err.message) || err) }, 502);
  }
});
