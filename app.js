// ============================================================
// GO BARISHAL ADMIN CRM — HARDENED SUPABASE & GOOGLE SHEETS ENGINE
// ============================================================
const SUPABASE_URL = 'https://bgtauxcgptxddbtbaxmx.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IZXzzBSjZzbFrqxnhhus9g_9myHECV8';
const MKT_SHEET_API_URL = 'https://script.google.com/macros/s/AKfycbyAYFuoGN6wjR-yvuFmpB2HBrlvbOlQ0UiQoXO6smSqwHHnds-xz2KGnqufds9PJlWkLg/exec';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const sb = db;

let allDrivers = [];
let allProfilesMap = {};
let allPaymentsMap = {};
let allRidesMap = {};
let allPromosMap = {};
let allMktCampaignsMap = {};
let allLiveRidesMap = {};
let activeTab = 'dashboard';
let barChartObj = null;
let doughnutChartObj = null;
let lineChartObj = null;
let fleetMap = null;
let fleetLayer = null;
let mapTimer = null;
let lockCountdownTimer = null;
let driverMarkersMap = {};
let allMapDriversCache = [];
let cachedAnnouncementsMap = {};
let isMarketingHubOpen = false;
let currentEarningSnapshot = null;
let adminTurnstileWidgetId = null;
let adminTurnstileToken = '';
let allDevicesList = [];
let allSupportTicketsMap = {};

// ============================================================
// SECURITY HELPERS: XSS ESCAPING, URL SANITIZATION & AUTH TOKEN
// ============================================================
function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (/^https:\/\//i.test(val)) {
    return escapeHTML(val);
  }
  return '';
}

async function getAdminAccessToken() {
  const { data: { session }, error } = await db.auth.getSession();
  if (error || !session || !session.access_token) {
    return null;
  }
  return session.access_token;
}

async function postToMarketingSheet(payload) {
  const accessToken = await getAdminAccessToken();
  if (!accessToken) {
    throw new Error('Unauthorized: Admin session expired. Please sign in again.');
  }

  const res = await fetch(MKT_SHEET_API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      ...payload,
      access_token: accessToken
    })
  });

  if (!res.ok) {
    throw new Error(`HTTP Error: ${res.status}`);
  }

  const data = await res.json();
  if (!data || data.success === false || data.error) {
    throw new Error(data?.error || 'Google Sheet আপডেট ব্যর্থ হয়েছে');
  }

  return data;
}

function showToast(msg) {
  const box = document.getElementById('toast-container');
  if (!box) return;
  const item = document.createElement('div');
  item.className = 'toast';
  item.textContent = msg;
  box.appendChild(item);
  setTimeout(() => item.remove(), 3500);
}

function showGbLoader(text = 'ডেটা লোড হচ্ছে...') {
  const el = document.getElementById('gb-preloader');
  if (!el) return;
  const txt = el.querySelector('.gb-loader-text');
  if (txt) txt.textContent = text;
  el.classList.remove('fade-out');
}

function hideGbLoader() {
  const el = document.getElementById('gb-preloader');
  if (!el) return;
  el.classList.add('fade-out');
}

function showTableLoader(tbodyId, colSpan, label = 'ডাটা লোড হচ্ছে...') {
  const el = document.getElementById(tbodyId);
  if (!el) return;
  el.innerHTML = `
    <tr>
      <td colspan="${Number(colSpan) || 1}">
        <div class="table-loader-box">
          <div class="sa-spinner"></div>
          <span>${escapeHTML(label)}</span>
        </div>
      </td>
    </tr>
  `;
}

// ============================================================
// 1. AUTHENTICATION, SERVER + CLIENT 5-MIN LOCKDOWN & ADMIN ROLE GUARD
// ============================================================
function startLockCountdown(lockUntilMs) {
  const errBox = document.getElementById('login-error');
  const btn = document.getElementById('login-btn');
  const emailInput = document.getElementById('login-email');
  const passInput = document.getElementById('login-password');

  if (!btn || !errBox) return;

  localStorage.setItem('gb_login_lock_until', String(lockUntilMs));
  btn.disabled = true;
  if (emailInput) emailInput.disabled = true;
  if (passInput) passInput.disabled = true;
  errBox.classList.remove('hidden');

  if (lockCountdownTimer) clearInterval(lockCountdownTimer);
  const updateTimer = () => {
    const rem = lockUntilMs - Date.now();
    if (rem <= 0) {
      clearInterval(lockCountdownTimer);
      localStorage.removeItem('gb_login_lock_until');
      localStorage.removeItem('gb_failed_attempts');
      btn.disabled = false;
      btn.textContent = 'সাইন ইন করুন';
      if (emailInput) emailInput.disabled = false;
      if (passInput) passInput.disabled = false;
      errBox.classList.add('hidden');
      return;
    }
    const mins = String(Math.floor(rem / 60000)).padStart(2, '0');
    const secs = String(Math.floor((rem % 60000) / 1000)).padStart(2, '0');
    btn.textContent = `লক করা আছে (${mins}:${secs})`;
    errBox.textContent = `পরপর ৩ বার ভুল পাসওয়ার্ড দেওয়ায় ৫ মিনিটের জন্য লগইন বন্ধ করা হয়েছে। অপেক্ষা করুন: ${mins}:${secs}`;
  };

  updateTimer();
  lockCountdownTimer = setInterval(updateTimer, 1000);
}

function enforceLoginLockUI() {
  const lockUntil = Number(localStorage.getItem('gb_login_lock_until') || 0);
  if (Date.now() < lockUntil) {
    startLockCountdown(lockUntil);
    return true;
  }
  return false;
}

function mountAdminWorkspace() {
  const mount = document.getElementById('secure-app-mount');
  if (!mount || mount.children.length > 0) return;
  const tpl = document.getElementById('admin-crm-template');
  if (!tpl) return;
  mount.appendChild(tpl.content.cloneNode(true));
  bindWorkspaceForms();
}

function bindWorkspaceForms() {
  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        id: 1,
        bike_base_fare: parseFloat(document.getElementById('set-bike-base').value),
        bike_per_km: parseFloat(document.getElementById('set-bike-km').value),
        bike_min_fare: parseFloat(document.getElementById('set-bike-min').value),
        cng_base_fare: parseFloat(document.getElementById('set-cng-base').value),
        cng_per_km: parseFloat(document.getElementById('set-cng-km').value),
        cng_min_fare: parseFloat(document.getElementById('set-cng-min').value),
        car_base_fare: parseFloat(document.getElementById('set-car-base').value),
        car_per_km: parseFloat(document.getElementById('set-car-km').value),
        car_min_fare: parseFloat(document.getElementById('set-car-min').value),
        weekly_pass_price: parseFloat(document.getElementById('set-weekly-price').value),
        bkash_number: document.getElementById('set-bkash-num').value.trim(),
        support_phone: document.getElementById('set-support-phone').value.trim(),
        updated_at: new Date().toISOString()
      };
      const { error } = await db.from('public_settings').upsert(payload);
      if (error) return showToast('সেভ ব্যর্থ: ' + error.message);
      showToast('ভাড়া ও বিকাশ নম্বর সফলভাবে সেভ হয়েছে!');
    });
  }

  const sysCtrlForm = document.getElementById('system-controls-form');
  if (sysCtrlForm) {
    sysCtrlForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveSystemControls(false);
    });

    ['ctrl-emergency-mode', 'ctrl-passenger-maint', 'ctrl-rider-maint', 'ctrl-new-rides', 'ctrl-pilot-mode'].forEach((switchId) => {
      const sw = document.getElementById(switchId);
      if (sw) {
        sw.addEventListener('change', () => saveSystemControls(true));
      }
    });
  }

  // ১. ইমেজ ব্যানার বিজ্ঞাপন ফর্ম
  const bannerForm = document.getElementById('banner-ad-form');
  const annImageInput = document.getElementById('ann-image-url');
  if (annImageInput) {
    ['input', 'paste', 'change'].forEach((evt) => {
      annImageInput.addEventListener(evt, () => {
        setTimeout(() => updateAnnouncementBannerPreview(annImageInput.value), 0);
      });
    });
  }

  if (bannerForm) {
    bannerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('banner-edit-id')?.value.trim();
      const imageUrlRaw = document.getElementById('ann-image-url')?.value.trim() || '';
      if (!imageUrlRaw) return showToast('ব্যানার ছবির URL দিন');
      if (!/^https?:\/\//i.test(imageUrlRaw)) {
        return showToast('বৈধ http:// বা https:// ইমেজ URL দিন');
      }

      const startsRaw = document.getElementById('banner-starts-at')?.value;
      const expiresRaw = document.getElementById('banner-expires-at')?.value;
      const labelText = document.getElementById('banner-label')?.value.trim() || 'Promo Banner';

      const payload = {
        target_app: document.getElementById('banner-target').value,
        badge_text: 'BANNER_AD',
        title: labelText,
        message: labelText,
        image_url: imageUrlRaw,
        starts_at: startsRaw ? new Date(startsRaw).toISOString() : new Date().toISOString(),
        expires_at: expiresRaw ? new Date(expiresRaw).toISOString() : null
      };

      if (editId) {
        const { error } = await db.from('app_announcements').update(payload).eq('id', editId);
        if (error) return showToast('ব্যানার আপডেট ব্যর্থ: ' + error.message);
        showToast('ইমেজ ব্যানার আপডেট হয়েছে!');
      } else {
        payload.is_active = true;
        const { error } = await db.from('app_announcements').insert(payload);
        if (error) return showToast('ব্যানার পাবলিশ ব্যর্থ: ' + error.message);
        showToast('ইমেজ ব্যানার শিডিউল/পাবলিশ হয়েছে!');
      }

      resetBannerAdForm();
      loadAnnouncements();
    });
  }

  // ২. টেক্সট নোটিফিকেশন ও নোটিশ ফর্ম
  const annForm = document.getElementById('announcement-form');
  if (annForm) {
    annForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const startsRaw = document.getElementById('ann-starts-at')?.value;
      const expiresRaw = document.getElementById('ann-expires-at')?.value;

      const payload = {
        target_app: document.getElementById('ann-target').value,
        badge_text: document.getElementById('ann-badge').value.trim() || 'Notice',
        title: document.getElementById('ann-title').value.trim(),
        message: document.getElementById('ann-message').value.trim(),
        image_url: null,
        starts_at: startsRaw ? new Date(startsRaw).toISOString() : new Date().toISOString(),
        expires_at: expiresRaw ? new Date(expiresRaw).toISOString() : null,
        is_active: true
      };
      const { error } = await db.from('app_announcements').insert(payload);
      if (error) return showToast('পাবলিশ ব্যর্থ: ' + error.message);
      showToast('টেক্সট নোটিফিকেশন শিডিউল/পাবলিশ হয়েছে!');
      document.getElementById('ann-title').value = '';
      document.getElementById('ann-message').value = '';
      if (document.getElementById('ann-starts-at')) document.getElementById('ann-starts-at').value = '';
      if (document.getElementById('ann-expires-at')) document.getElementById('ann-expires-at').value = '';
      loadAnnouncements();
    });
  }

  // ৩. প্রোমো কোড ফর্ম
  const promoForm = document.getElementById('promo-form');
  if (promoForm) {
    promoForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const expiresRaw = document.getElementById('promo-expires-at').value;
      const payload = {
        code: document.getElementById('promo-code').value.trim().toUpperCase(),
        discount_type: document.getElementById('promo-type').value,
        discount_value: parseFloat(document.getElementById('promo-value').value),
        max_discount: parseFloat(document.getElementById('promo-max').value) || 0,
        min_fare: parseFloat(document.getElementById('promo-min').value) || 0,
        max_uses_per_user: parseInt(document.getElementById('promo-max-uses').value, 10) || 1,
        expires_at: expiresRaw ? new Date(expiresRaw).toISOString() : null,
        is_active: true
      };
      if (!payload.code) return showToast('প্রোমো কোড লিখুন');
      const { error } = await db.from('promo_codes').insert(payload);
      if (error) return showToast('প্রোমো তৈরি ব্যর্থ: ' + error.message);
      showToast(`প্রোমো কোড ${payload.code} তৈরি হয়েছে!`);
      document.getElementById('promo-code').value = '';
      document.getElementById('promo-value').value = '';
      document.getElementById('promo-max-uses').value = '1';
      document.getElementById('promo-expires-at').value = '';
      loadPromoCodes();
    });
  }

  // ৪. মার্কেটিং খরচ ও ক্যাম্পেইন ফর্ম
  const mktSpendForm = document.getElementById('marketing-spend-form');
  if (mktSpendForm) {
    mktSpendForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = mktSpendForm.querySelector('button[type="submit"]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Google Sheet-এ সেভ হচ্ছে...';
      }

      try {
        await postToMarketingSheet({
          action: 'add_campaign',
          campaign_name: document.getElementById('mkt-camp-name').value.trim(),
          platform: document.getElementById('mkt-camp-platform').value,
          spend_bdt: parseFloat(document.getElementById('mkt-camp-spend').value) || 0,
          ad_reach: parseInt(document.getElementById('mkt-camp-reach').value, 10) || 0,
          link_clicks: parseInt(document.getElementById('mkt-camp-clicks').value, 10) || 0,
          notes: document.getElementById('mkt-camp-notes').value.trim()
        });
        showToast('Google Sheet-এ মার্কেটিং ডেটা সেভ হয়েছে!');
        mktSpendForm.reset();
        setTimeout(loadMarketingHub, 800);
      } catch (err) {
        showToast(err.message || 'সেভ ব্যর্থ হয়েছে');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'খরচ ও ডেটা সেভ করুন';
        }
      }
    });
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  if (window.location.search) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  enforceLoginLockUI();

  const { data: { session } } = await db.auth.getSession();
  if (session) {
    showGbLoader('ড্যাশবোর্ড লোড হচ্ছে...');
    try {
      await verifyAdminSession(session.user.id);
    } finally {
      hideGbLoader();
    }
  } else {
    hideGbLoader();
  }
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (enforceLoginLockUI()) return;

  const errBox = document.getElementById('login-error');
  const btn = document.getElementById('login-btn');

  const trap = document.getElementById('bot-trap');
  if (trap && trap.value !== '') return;

  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;

  errBox.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'যাচাই করা হচ্ছে...';

  const { data: lockCheck, error: lockError } = await db.rpc('check_or_record_login_attempt', {
    p_email: email,
    p_action: 'check'
  });

  if (lockError || !lockCheck) {
    if (window.turnstile) turnstile.reset();
    btn.disabled = false;
    btn.textContent = 'সাইন ইন করুন';
    errBox.textContent = 'সার্ভার নিরাপত্তা যাচাই ব্যর্থ হয়েছে। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।';
    errBox.classList.remove('hidden');
    return;
  }

  if (lockCheck.locked) {
    if (window.turnstile) turnstile.reset();
    const unlockAt = Date.now() + (Number(lockCheck.seconds_left) || 300) * 1000;
    startLockCountdown(unlockAt);
    return;
  }



  if (!adminTurnstileToken) {
    const msg = 'নিরাপত্তা যাচাই (ক্যাপচা) সম্পন্ন হওয়া পর্যন্ত অনুগ্রহ করে অপেক্ষা করুন।';
    if (typeof showToast === 'function') showToast(msg);
    if (errBox) {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    }
    btn.disabled = false;
    btn.textContent = 'সাইন ইন করুন';
    return;
  }

  const { data, error } = await db.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: adminTurnstileToken }
  });

  if (error) {
    console.error('[CRM Login Error]', error);
    resetAdminTurnstile();
    btn.disabled = false;
    btn.textContent = 'সাইন ইন করুন';

    const errMsg = String(error.message || '').toLowerCase();
    const isInvalidCreds =
      errMsg.includes('invalid login credentials') ||
      errMsg.includes('invalid email or password') ||
      errMsg.includes('email not confirmed');

    const displayMsg = isInvalidCreds
      ? 'ভুল ইমেইল বা পাসওয়ার্ড!'
      : 'লগইন ব্যর্থ: ' + (error.message || 'অজানা ত্রুটি');

    if (isInvalidCreds && typeof recordFailedLoginAttempt === 'function') {
      recordFailedLoginAttempt();
    }
    if (typeof showToast === 'function') showToast(displayMsg);
    if (errBox) {
      errBox.textContent = displayMsg;
      errBox.classList.remove('hidden');
    }
    return;
  }

  await db.rpc('check_or_record_login_attempt', { p_email: email, p_action: 'reset' });
  localStorage.removeItem('gb_failed_attempts');
  localStorage.removeItem('gb_login_lock_until');
  btn.disabled = false;
  btn.textContent = 'সাইন ইন করুন';

  showGbLoader('অ্যাডমিন প্যানেল লোড হচ্ছে...');
  try {
    await verifyAdminSession(data.user.id);
  } finally {
    hideGbLoader();
  }
});

async function verifyAdminSession(userId) {
  const errBox = document.getElementById('login-error');
  const { data: profile, error } = await db
    .from('profiles')
    .select('role, full_name')
    .eq('id', userId)
    .single();

  if (error || !profile || !['admin', 'super_admin'].includes(profile.role)) {
    await db.auth.signOut();
    errBox.textContent = 'Access Denied: Admin privileges required';
    errBox.classList.remove('hidden');
    return;
  }

  mountAdminWorkspace();

  const dateChip = document.getElementById('today-date-chip');
  if (dateChip) dateChip.textContent = new Date().toLocaleDateString('en-GB');
  document.getElementById('admin-name-display').textContent = profile.full_name || 'Admin';
  document.getElementById('login-screen').classList.add('hidden');

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await db.auth.signOut();
    location.reload();
  });

  initSidebarEvents();
  await cacheProfiles();
  await loadDashboard();
}

// ============================================================
// 2. NAVIGATION & TAB ROUTING
// ============================================================
function initSidebarEvents() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');

  document.getElementById('menu-toggle').addEventListener('click', () => {
    sidebar.classList.toggle('open');
    if (backdrop) backdrop.classList.toggle('show', sidebar.classList.contains('open'));
  });

  document.getElementById('sidebar-close').addEventListener('click', () => {
    sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.remove('show');
  });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
}

function switchTab(tabName) {
  if (isMarketingHubOpen) {
    isMarketingHubOpen = false;
    const opsView = document.querySelector('.main-panel > .content-body:not(#marketing-workspace-view)');
    const mktView = document.getElementById('marketing-workspace-view');
    const btn = document.getElementById('toggle-marketing-hub-btn');
    const lbl = document.getElementById('gb-hub-btn-label');
    if (mktView) mktView.classList.add('hidden');
    if (opsView) opsView.classList.remove('hidden');
    if (btn) btn.classList.remove('is-active');
    if (lbl) lbl.textContent = 'Marketing Hub';
  }

  activeTab = tabName;
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (sidebar) sidebar.classList.remove('open');
  if (backdrop) backdrop.classList.remove('show');

  document.querySelectorAll('.nav-item, .m-nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
  const targetTab = document.getElementById(`tab-${tabName}`);
  if (targetTab) targetTab.classList.add('active');

  refreshCurrentTab();
}

async function refreshCurrentTab() {
  if (isMarketingHubOpen) return loadMarketingHub();
  if (activeTab === 'promotions') await loadPromotionsAndAds();
  if (activeTab === 'dashboard') await loadDashboard();
  if (activeTab === 'map') initOrRefreshMap();
  if (activeTab === 'drivers') await loadDrivers();
  if (activeTab === 'payments') await loadPayments();
  if (activeTab === 'rides') await loadRides();
  if (activeTab === 'passengers') await loadPassengersAndReports();
  if (activeTab === 'settings') await loadSettings();
  if (activeTab === 'devices') await loadDevices();
}

async function cacheProfiles() {
  const { data } = await db.from('profiles').select('id, full_name, phone, contact_email, role, status, device_id');
  allProfilesMap = {};
  (data || []).forEach((p) => { allProfilesMap[p.id] = p; });
}
// ============================================================
// 3. DASHBOARD OVERVIEW & PURPLE BRAND CHARTS
// ============================================================
async function loadDashboard() {
  await cacheProfiles();
  const [ridesRes, driversRes, paymentsRes] = await Promise.all([
    db.from('rides').select('*').order('created_at', { ascending: false }),
    db.from('drivers').select('*'),
    db.from('payments').select('amount, status')
  ]);

  const rides = ridesRes.data || [];
  const drivers = driversRes.data || [];
  const payments = paymentsRes.data || [];

  const completedRides = rides.filter((r) => r.status === 'completed');
  const onlineDrivers = drivers.filter((d) => d.is_online);

  const bikeTotal = drivers.filter((d) => d.vehicle_type === 'bike').length;
  const cngTotal = drivers.filter((d) => d.vehicle_type === 'cng').length;
  const carTotal = drivers.filter((d) => d.vehicle_type === 'car').length;

  const bikeOnline = onlineDrivers.filter((d) => d.vehicle_type === 'bike').length;
  const cngOnline = onlineDrivers.filter((d) => d.vehicle_type === 'cng').length;
  const carOnline = onlineDrivers.filter((d) => d.vehicle_type === 'car').length;

  const pendingPayCount = payments.filter((p) => p.status === 'pending').length;
  const passRevenue = payments
    .filter((p) => p.status === 'approved')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const totalGmv = completedRides.reduce((sum, r) => sum + Number(r.final_fare || r.offered_fare || 0), 0);

  document.getElementById('kpi-total-rides').textContent = rides.length;
  document.getElementById('kpi-completed-rides').textContent = completedRides.length;
  document.getElementById('kpi-online-drivers').textContent = onlineDrivers.length;
  document.getElementById('kpi-driver-breakdown').textContent = `Bike: ${bikeOnline} | CNG: ${cngOnline} | Car: ${carOnline}`;
  document.getElementById('kpi-pending-payments').textContent = pendingPayCount;
  document.getElementById('kpi-revenue').textContent = `৳${passRevenue.toLocaleString()}`;
  document.getElementById('kpi-gmv').textContent = `৳${totalGmv.toLocaleString()}`;

  const badge = document.getElementById('pending-badge');
  const bellDot = document.getElementById('bell-dot');
  if (pendingPayCount > 0) {
    badge.textContent = pendingPayCount;
    badge.classList.remove('hidden');
    bellDot.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
    bellDot.classList.add('hidden');
  }

  renderStarAdminCharts(completedRides, bikeTotal, cngTotal, carTotal);
  renderTopPerformers(drivers);
}

function renderStarAdminCharts(completedRides, bikeCnt, cngCnt, carCnt) {
  const labels = [];
  const counts = [];
  const gmvData = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const isoDay = d.toISOString().split('T')[0];
    labels.push(d.toLocaleDateString('en-US', { weekday: 'short' }));

    const dayTrips = completedRides.filter((r) => r.created_at && r.created_at.startsWith(isoDay));
    counts.push(dayTrips.length);
    gmvData.push(dayTrips.reduce((s, r) => s + Number(r.final_fare || r.offered_fare || 0), 0));
  }

  const barEl = document.getElementById('ridesBarChart');
  if (barEl && window.Chart) {
    if (barChartObj) barChartObj.destroy();
    barChartObj = new Chart(barEl.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: 'Completed Rides',
          data: counts,
          backgroundColor: '#4A148C',
          borderRadius: 6,
          barThickness: 24
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, border: { display: false } }
        }
      }
    });
  }

  const doughEl = document.getElementById('fleetDoughnutChart');
  const totalFleet = bikeCnt + cngCnt + carCnt || 1;
  if (doughEl && window.Chart) {
    if (doughnutChartObj) doughnutChartObj.destroy();
    doughnutChartObj = new Chart(doughEl.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: ['Bike', 'CNG', 'Car'],
        datasets: [{
          data: [bikeCnt, cngCnt, carCnt],
          backgroundColor: ['#4A148C', '#9333EA', '#14B8A6'],
          borderWidth: 0
        }]
      },
      options: {
        cutout: '68%',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } }
      }
    });
  }

  document.getElementById('fleet-legend').innerHTML = `
    <div class="legend-row"><span class="legend-dot" style="background:#4A148C"></span> Bike (${Math.round((bikeCnt / totalFleet) * 100)}%) — ${bikeCnt}</div>
    <div class="legend-row"><span class="legend-dot" style="background:#9333EA"></span> CNG (${Math.round((cngCnt / totalFleet) * 100)}%) — ${cngCnt}</div>
    <div class="legend-row"><span class="legend-dot" style="background:#14B8A6"></span> Car (${Math.round((carCnt / totalFleet) * 100)}%) — ${carCnt}</div>
  `;

  const lineEl = document.getElementById('gmvLineChart');
  if (lineEl && window.Chart) {
    if (lineChartObj) lineChartObj.destroy();
    lineChartObj = new Chart(lineEl.getContext('2d'), {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Trip Fare GMV (৳)',
          data: gmvData,
          borderColor: '#4A148C',
          backgroundColor: 'rgba(74, 20, 140, 0.1)',
          fill: true,
          tension: 0.4,
          pointRadius: 4,
          pointBackgroundColor: '#4A148C'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true }
        }
      }
    });
  }
}

function renderTopPerformers(drivers) {
  const sorted = [...drivers].sort((a, b) => (b.total_rides || 0) - (a.total_rides || 0)).slice(0, 4);
  const el = document.getElementById('top-performers-list');
  el.innerHTML = sorted.map((d) => {
    const prof = allProfilesMap[d.user_id] || allProfilesMap[d.id] || {};
    const rawName = prof.full_name || 'Rider';
    const safeName = escapeHTML(rawName);
    const safeInitial = escapeHTML(rawName.charAt(0).toUpperCase());
    const safeVehicle = escapeHTML((d.vehicle_type || '').toUpperCase());
    const safePlate = escapeHTML(d.vehicle_number || 'N/A');

    return `
      <div class="performer-row">
        <div class="perf-left">
          <div class="perf-avatar">${safeInitial}</div>
          <div>
            <div class="perf-name">${safeName}</div>
            <div class="perf-sub">${safeVehicle} • ${safePlate}</div>
          </div>
        </div>
        <div style="text-align:right">
          <strong>${Number(d.total_rides) || 0} Rides</strong>
          <div class="perf-sub">৳${Number(d.total_earnings) || 0}</div>
        </div>
      </div>
    `;
  }).join('') || '<p class="muted-text">কোনো ড্রাইভার ডাটা নেই।</p>';
}

// ============================================================
// 4. LIVE BARISHAL FLEET MAP & ROAD-WISE TRACKER
// ============================================================
const routeGeometryCache = {};

async function fetchRoadRouteCoords(lat1, lng1, lat2, lng2) {
  const key = `${Number(lat1).toFixed(4)},${Number(lng1).toFixed(4)}_${Number(lat2).toFixed(4)},${Number(lng2).toFixed(4)}`;
  if (routeGeometryCache[key]) return routeGeometryCache[key];

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${lng1},${lat1};${lng2},${lat2}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    const json = await res.json();
    if (json.code === 'Ok' && json.routes && json.routes[0]) {
      const coords = json.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      routeGeometryCache[key] = coords;
      return coords;
    }
  } catch (e) {}
  return [[lat1, lng1], [lat2, lng2]];
}

function initOrRefreshMap(targetDriverId = null) {
  if (!fleetMap) {
    fleetMap = L.map('barishal-map').setView([22.7010, 90.3535], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(fleetMap);
    fleetLayer = L.layerGroup().addTo(fleetMap);
  }
  setTimeout(() => fleetMap.invalidateSize(), 200);
  refreshMapData(targetDriverId);

  if (mapTimer) clearInterval(mapTimer);
  mapTimer = setInterval(() => {
    const autoEl = document.getElementById('auto-refresh-map');
    if (activeTab === 'map' && !isMarketingHubOpen && autoEl && autoEl.checked) {
      refreshMapData();
    }
  }, 5000);
}

async function refreshMapData(targetDriverId = null) {
  await cacheProfiles();
  const showOffline = document.getElementById('show-offline-riders')?.checked ?? false;

  const [drvRes, rideRes] = await Promise.all([
    db.from('drivers').select('*'),
    db.from('rides').select('*').in('status', ['searching', 'accepted', 'arrived', 'ongoing'])
  ]);

  allMapDriversCache = drvRes.data || [];
  const fifteenMinsAgo = Date.now() - 15 * 60 * 1000;
  const activeRides = (rideRes.data || []).filter((r) => {
    if (r.status === 'searching' && r.created_at) {
      return new Date(r.created_at).getTime() > fifteenMinsAgo;
    }
    return true;
  });

  allLiveRidesMap = {};
  activeRides.forEach((r) => { allLiveRidesMap[r.id] = r; });

  const datalist = document.getElementById('map-riders-datalist');
  if (datalist) {
    datalist.innerHTML = allMapDriversCache.map((d) => {
      const prof = allProfilesMap[d.user_id] || allProfilesMap[d.id] || {};
      const optVal = escapeHTML(prof.phone || d.vehicle_number || '');
      const optLabel = `${escapeHTML(prof.full_name || 'Rider')} (${escapeHTML((d.vehicle_type || '').toUpperCase())} - ${escapeHTML(d.vehicle_number || 'N/A')})`;
      return `<option value="${optVal}">${optLabel}</option>`;
    }).join('');
  }

  fleetLayer.clearLayers();
  driverMarkersMap = {};
  const palette = { bike: '#15803D', cng: '#B45309', car: '#4A148C' };

  allMapDriversCache.forEach((d) => {
    if (!d.lat || !d.lng) return;
    const ongoingRide = activeRides.find((r) => r.driver_id === d.id);
    const isOnline = Boolean(d.is_online);
    const isTarget = targetDriverId && d.id === targetDriverId;

    if (!isOnline && !ongoingRide && !showOffline && !isTarget) return;

    const prof = allProfilesMap[d.user_id] || allProfilesMap[d.id] || {};
    const pinColor = isOnline ? (palette[d.vehicle_type] || '#4A148C') : '#64748B';
    const lastSeen = d.last_heartbeat_at ? escapeHTML(new Date(d.last_heartbeat_at).toLocaleString('en-GB')) : 'অজানা';
    const safeRiderName = escapeHTML(prof.full_name || 'Rider');
    const safeVehicleType = escapeHTML((d.vehicle_type || '').toUpperCase());
    const safeVehicleNum = escapeHTML(d.vehicle_number || 'N/A');
    const safePhone = escapeHTML(prof.phone || '');
    const safePhoneDisplay = escapeHTML(prof.phone || 'N/A');

    const marker = L.circleMarker([d.lat, d.lng], {
      radius: ongoingRide ? 11 : 9,
      fillColor: pinColor,
      color: ongoingRide ? '#B91C1C' : '#FFFFFF',
      weight: ongoingRide ? 3 : 2,
      fillOpacity: isOnline ? 0.95 : 0.75,
      className: ongoingRide ? 'active-ride-pulse' : ''
    });

    if (ongoingRide) {
      marker.bindTooltip(
        `${safeRiderName} → ${escapeHTML(ongoingRide.passenger_name || 'Passenger')} (${escapeHTML(ongoingRide.status)})`,
        { permanent: true, direction: 'top', offset: [0, -10], className: 'map-rider-tag' }
      );
    }

    const ongoingHtml = ongoingRide ? `
      <div style="margin-top:6px; padding:6px; background:#FEE2E2; border-left:3px solid #B91C1C; font-size:12px;">
        <strong>চলমান রাইড (${escapeHTML(ongoingRide.status)}):</strong><br/>
        যাত্রী: ${escapeHTML(ongoingRide.passenger_name || 'N/A')} (${escapeHTML(ongoingRide.passenger_phone || '')})<br/>
        রুট: ${escapeHTML(ongoingRide.pickup_area || '')} → ${escapeHTML(ongoingRide.drop_area || '')}
      </div>
    ` : '';

    marker.bindPopup(`
      <div style="min-width:205px; line-height:1.5;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <strong>${safeRiderName}</strong>
          <span style="font-size:11px; padding:2px 7px; border-radius:99px; background:${isOnline ? '#DCFCE7' : '#F1F5F9'}; color:${isOnline ? '#14532D' : '#475569'}; font-weight:700;">
            ${isOnline ? 'ONLINE' : 'OFFLINE'}
          </span>
        </div>
        <div>গাড়ি: <strong>${safeVehicleType}</strong> (${safeVehicleNum})</div>
        <div>ফোন: <a href="tel:${safePhone}" style="color:#4A148C; font-weight:700;">${safePhoneDisplay}</a></div>
        <div style="font-size:11.5px; color:#64748B; margin-top:3px;">সর্বশেষ সিগন্যাল: ${lastSeen}</div>
        ${ongoingHtml}
      </div>
    `).addTo(fleetLayer);

    driverMarkersMap[d.id] = { marker, lat: d.lat, lng: d.lng, driver: d, profile: prof };
  });

  for (const r of activeRides) {
    const assignedDrv = r.driver_id ? driverMarkersMap[r.driver_id] : null;
    const targetLat = r.status === 'ongoing' && r.drop_lat ? r.drop_lat : r.pickup_lat;
    const targetLng = r.status === 'ongoing' && r.drop_lng ? r.drop_lng : r.pickup_lng;

    if (r.pickup_lat && r.pickup_lng) {
      L.marker([r.pickup_lat, r.pickup_lng])
        .bindPopup(`<strong>পিকআপ (${escapeHTML(r.status)})</strong><br/>স্থান: ${escapeHTML(r.pickup_area || r.pickup_text)}<br/>যাত্রী: ${escapeHTML(r.passenger_name || 'N/A')} (${escapeHTML(r.passenger_phone || '')})`)
        .addTo(fleetLayer);
    }

    if (r.drop_lat && r.drop_lng) {
      L.circleMarker([r.drop_lat, r.drop_lng], {
        radius: 7,
        fillColor: '#B91C1C',
        color: '#FFFFFF',
        weight: 2,
        fillOpacity: 0.9
      }).bindPopup(`<strong>গন্তব্য (Drop):</strong> ${escapeHTML(r.drop_area || r.drop_text || '')}`).addTo(fleetLayer);
    }

    if (assignedDrv && targetLat && targetLng) {
      const roadPath = await fetchRoadRouteCoords(assignedDrv.lat, assignedDrv.lng, targetLat, targetLng);
      L.polyline(roadPath, {
        color: r.status === 'ongoing' ? '#15803D' : '#4A148C',
        weight: 4.5,
        opacity: 0.9,
        lineJoin: 'round'
      }).addTo(fleetLayer);
    }
  }

  const stripEl = document.getElementById('live-rides-strip');
  if (stripEl) {
    stripEl.innerHTML = activeRides.map((r) => {
      const drvEntry = r.driver_id ? driverMarkersMap[r.driver_id] : null;
      const riderName = drvEntry ? escapeHTML(drvEntry.profile.full_name || 'Rider') : 'রাইডার খোঁজা হচ্ছে...';
      const safeRideId = escapeHTML(r.id);
      const safeDriverId = escapeHTML(r.driver_id || '');
      const dataAttrs = drvEntry
        ? `data-action="track-driver" data-id="${safeDriverId}"`
        : (r.pickup_lat && r.pickup_lng ? `data-action="focus-pickup" data-id="${safeRideId}"` : '');

      return `
        <div class="live-ride-pill-card" ${dataAttrs}>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span class="status-badge sb-red">${escapeHTML((r.status || '').toUpperCase())}</span>
            <strong>৳${Number(r.final_fare || r.offered_fare || 0)}</strong>
          </div>
          <div><strong>রাইডার:</strong> ${riderName}</div>
          <div><strong>যাত্রী:</strong> ${escapeHTML(r.passenger_name || 'N/A')} (${escapeHTML(r.passenger_phone || '')})</div>
          <div class="muted-text" style="margin-top:3px;">${escapeHTML(r.pickup_area || '')} → ${escapeHTML(r.drop_area || '')}</div>
        </div>
      `;
    }).join('') || '<p class="muted-text" style="grid-column:1/-1;">এই মুহূর্তে কোনো রাইড চলমান নেই।</p>';
  }

  if (targetDriverId && driverMarkersMap[targetDriverId]) {
    const target = driverMarkersMap[targetDriverId];
    fleetMap.setView([target.lat, target.lng], 16);
    target.marker.openPopup();
  }
}

function focusRiderOnMap(query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return showToast('রাইডারের ফোন নম্বর, নাম বা গাড়ির নম্বর লিখুন');

  const foundDriver = allMapDriversCache.find((d) => {
    const prof = allProfilesMap[d.user_id] || allProfilesMap[d.id] || {};
    const hay = `${prof.full_name || ''} ${prof.phone || ''} ${d.vehicle_number || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (!foundDriver || !foundDriver.lat || !foundDriver.lng) {
    return showToast('ম্যাপে এই রাইডারের কোনো GPS লোকেশন পাওয়া যায়নি');
  }

  refreshMapData(foundDriver.id);
}

function trackDriverOnMap(driverId) {
  switchTab('map');
  setTimeout(() => initOrRefreshMap(driverId), 250);
}

// ============================================================
// 5. DRIVER MANAGEMENT (ONBOARDING, VERIFIED, CONTACT EMAIL & EARNINGS)
// ============================================================
async function loadDrivers() {
  showTableLoader('drivers-tbody', 8, 'ড্রাইভার তালিকা লোড হচ্ছে...');
  await cacheProfiles();
  const { data, error } = await db.from('drivers').select('*').order('created_at', { ascending: false });
  if (error) return showToast('ড্রাইভার লোড ব্যর্থ হয়েছে: ' + error.message);

  const weight = { pending: 1, approved: 2, rejected: 3, suspended: 4 };
  allDrivers = (data || []).sort((a, b) => (weight[a.status] || 5) - (weight[b.status] || 5));
  renderDriversTable();
}

function renderDriversTable() {
  const q = document.getElementById('driver-search').value.toLowerCase();
  const filter = document.getElementById('driver-filter').value;
  const now = new Date();

  const rows = allDrivers.filter((d) => {
    const prof = allProfilesMap[d.user_id] || allProfilesMap[d.id] || {};
    if (prof.role && prof.role !== 'driver' && d.status !== 'pending') return false;

    const emailVal = d.contact_email || prof.contact_email || '';
    const hay = `${prof.full_name || ''} ${prof.phone || ''} ${emailVal} ${d.area || ''} ${d.vehicle_number || ''}`.toLowerCase();
    if (q && !hay.includes(q)) return false;

    const expired = !d.package_expires_at || new Date(d.package_expires_at) < now;
    if (filter === 'online') return d.is_online;
    if (filter === 'approved') return d.status === 'approved';
    if (filter === 'pending') return (d.status || 'pending') === 'pending';
    if (filter === 'rejected') return d.status === 'rejected';
    if (filter === 'suspended') return d.status === 'suspended';
    if (filter === 'expired') return expired;
    return true;
  });

  document.getElementById('drivers-tbody').innerHTML = rows.map((d) => {
    const prof = allProfilesMap[d.user_id] || allProfilesMap[d.id] || {};
    const exp = d.package_expires_at ? new Date(d.package_expires_at) : null;
    const validPass = exp && exp > now;

    const safeDriverId = escapeHTML(d.id);
    const safeName = escapeHTML(prof.full_name || 'N/A');
    const safePhone = escapeHTML(prof.phone || '');
    const rawEmail = (d.contact_email || prof.contact_email || '').trim();
    const safeEmail = escapeHTML(rawEmail);

    const emailCompact = rawEmail
      ? `<div style="margin-top:3px;font-size:11.5px;">✉ <code>${safeEmail}</code> <button type="button" class="btn btn-sm btn-white" style="padding:1px 6px;font-size:10px;" data-action="copy-text" data-val="${safeEmail}">Copy</button> <button type="button" class="btn btn-sm btn-white" style="padding:1px 6px;font-size:10px;" data-action="edit-driver-email" data-id="${safeDriverId}">Edit</button></div>`
      : `<div style="margin-top:3px;font-size:11.5px;"><span class="text-skipped">✉ ইমেইল যুক্ত নেই</span> <button type="button" class="btn btn-sm btn-white" style="padding:1px 6px;font-size:10px;" data-action="edit-driver-email" data-id="${safeDriverId}">+ Add Email</button></div>`;

    const safeArea = d.area && d.area.trim() ? escapeHTML(d.area) : 'এলাকা নেই';
    const safeNid = d.nid_number && d.nid_number.trim() ? escapeHTML(d.nid_number) : 'Skipped';
    const safeLicense = d.license_number && d.license_number.trim() ? escapeHTML(d.license_number) : 'Skipped';
    const safeVehicleType = escapeHTML((d.vehicle_type || 'bike').toUpperCase());
    const safeVehicleNumber = d.vehicle_number && d.vehicle_number.trim() ? escapeHTML(d.vehicle_number) : 'No Plate';

    const st = d.status || 'pending';
    const safeStatus = escapeHTML(st);
    const statusCls = st === 'approved' ? 'sb-green' : (st === 'rejected' || st === 'suspended' ? 'sb-red' : 'sb-amber');
    const rowCls = st === 'pending' ? 'row-pending-highlight' : '';

    const verifiedBadge = d.is_verified ? '<span title="Verified Rider" style="color:#15803D;font-weight:700;">✔</span>' : '';
    const termsText = d.terms_accepted ? '✓ সম্মত' : 'অসম্মত';

    return `
      <tr class="${rowCls}">
        <td>
          <strong>${safeName}</strong> ${verifiedBadge} <span class="online-dot ${d.is_online ? 'on' : 'off'}"></span>
          <div class="muted-text" style="font-size:11.5px;">${safePhone} • ${termsText}</div>
          ${emailCompact}
        </td>
        <td>
          <strong>${safeArea}</strong>
          <div class="muted-text" style="font-size:11px;">NID: ${safeNid} • Lic: ${safeLicense}</div>
        </td>
        <td><span class="status-badge sb-blue">${safeVehicleType}</span> <span style="font-size:12px;">${safeVehicleNumber}</span></td>
        <td><strong>★ ${Number(d.rating_avg || 0).toFixed(1)}</strong> <span class="muted-text">(${Number(d.total_rides) || 0} রাইড • ৳${Number(d.total_earnings) || 0})</span></td>
        <td><strong>${Number(d.free_rides_left ?? 0)}</strong></td>
        <td><span class="status-badge ${validPass ? 'sb-green' : 'sb-red'}">${validPass ? escapeHTML(exp.toLocaleDateString()) : 'Expired'}</span></td>
        <td><span class="status-badge ${statusCls}">${safeStatus}</span></td>
        <td style="text-align:right;">
          <select class="sa-select" data-driver-action-select data-id="${safeDriverId}" style="min-width:155px;padding:6px 10px;font-size:12.5px;font-weight:600;cursor:pointer;">
            <option value="">Select Action...</option>
            ${st !== 'approved' ? '<option value="approve-driver">✅ Approve Rider</option>' : ''}
            ${st !== 'rejected' && st !== 'approved' ? '<option value="reject-driver">✖ Reject Rider</option>' : ''}
            ${st === 'approved' ? '<option value="suspend-driver">⛔ Suspend Rider</option>' : ''}
            <option value="toggle-verified">${d.is_verified ? '✔ Remove Verified' : '🏅 Mark Verified'}</option>
            <option value="open-earning-sheet">📊 Earning Sheet</option>
            <option value="track-driver">📍 Track on Map</option>
            <option value="grant-pass">🎟️ Grant +7 Days Pass</option>
            <option value="free-rides">🎁 Edit Free Rides</option>
            <option value="reset-driver-pass">🔑 Reset Password</option>
          </select>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="8">কোনো ড্রাইভার পাওয়া যায়নি।</td></tr>';
}

async function editDriverContactEmail(driverId) {
  const drv = allDrivers.find((d) => String(d.id) === String(driverId));
  if (!drv) return;
  const uid = drv.user_id || drv.id;
  const prof = allProfilesMap[uid] || {};
  const current = (drv.contact_email || prof.contact_email || '').trim();

  const newEmail = prompt('রাইডারের Contact Email (Gmail) লিখুন:', current);
  if (newEmail === null) return;
  const trimmed = newEmail.trim();

  const [dRes, pRes] = await Promise.all([
    db.from('drivers').update({ contact_email: trimmed || null }).eq('id', drv.id),
    db.from('profiles').update({ contact_email: trimmed || null }).eq('id', uid)
  ]);

  if (dRes.error && pRes.error) {
    return showToast('❌ ইমেইল সেভ ব্যর্থ: ' + (dRes.error?.message || pRes.error?.message));
  }
  showToast('✅ রাইডারের ইমেইল আপডেট হয়েছে!');
  loadDrivers();
}
async function setDriverStatus(driverId, status) {
  const drv = allDrivers.find((d) => String(d.id) === String(driverId));
  const { error } = await db
    .from('drivers')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', driverId);
  if (error) return showToast('আপডেট ব্যর্থ হয়েছে: ' + error.message);

  if (status === 'approved' && drv) {
    const uid = drv.user_id || drv.id;
    await db.from('profiles').update({ role: 'driver', status: 'active' }).eq('id', uid);
  }

  const label = status === 'approved' ? 'অনুমোদিত (Approved) — Online বাটন আনলক হয়েছে!' : status;
  showToast(`ড্রাইভার স্ট্যাটাস ${label}`);
  loadDrivers();
}

async function toggleDriverVerified(driverId) {
  const drv = allDrivers.find((d) => String(d.id) === String(driverId));
  if (!drv) return;
  const nextVal = !Boolean(drv.is_verified);

  const { error } = await db
    .from('drivers')
    .update({ is_verified: nextVal, updated_at: new Date().toISOString() })
    .eq('id', driverId);

  if (error) return showToast('Verified আপডেট ব্যর্থ: ' + error.message);
  showToast(nextVal ? 'রাইডারকে Verified ব্যাজ দেওয়া হয়েছে!' : 'Verified ব্যাজ সরানো হয়েছে');
  loadDrivers();
}

async function grantWeeklyPass(driverId, currentExp) {
  const base = currentExp && new Date(currentExp) > new Date() ? new Date(currentExp) : new Date();
  base.setDate(base.getDate() + 7);
  const { error } = await db.from('drivers').update({ package_expires_at: base.toISOString(), status: 'approved' }).eq('id', driverId);
  if (error) return showToast('প্যাকেজ যোগ করা যায়নি');
  showToast('+৭ দিনের আনলিমিটেড পাস যুক্ত হয়েছে!');
  loadDrivers();
}

async function updateFreeRides(driverId, current) {
  const val = prompt('নতুন ফ্রি রাইড সংখ্যা দিন:', current);
  if (val === null || isNaN(val)) return;
  const { error } = await db.from('drivers').update({ free_rides_left: parseInt(val, 10) }).eq('id', driverId);
  if (error) return showToast('আপডেট ব্যর্থ হয়েছে');
  showToast('ফ্রি রাইড আপডেট হয়েছে');
  loadDrivers();
}

// ============================================================
// 6. BKASH WEEKLY PASS VERIFICATION (RPC + SUBSCRIPTION ON/OFF)
// ============================================================
async function loadPayments() {
  showTableLoader('payments-tbody', 6, 'বিকাশ পেমেন্ট রেকর্ড লোড হচ্ছে...');
  await cacheProfiles();
  const [payRes, drvRes] = await Promise.all([
    db.from('payments').select('*').order('submitted_at', { ascending: false }),
    db.from('drivers').select('id, user_id, package_expires_at')
  ]);

  const drvMap = {};
  (drvRes.data || []).forEach((d) => { drvMap[d.id] = d; });

  allPaymentsMap = {};
  (payRes.data || []).forEach((p) => { allPaymentsMap[p.id] = p; });

  const now = new Date();
  const sorted = (payRes.data || []).sort((a, b) => (a.status === 'pending' ? -1 : 1));

  document.getElementById('payments-tbody').innerHTML = sorted.map((p) => {
    const drv = drvMap[p.driver_id] || {};
    const uid = drv.user_id || p.driver_id;
    const prof = allProfilesMap[uid] || {};
    const cls = p.status === 'approved' ? 'sb-green' : p.status === 'rejected' ? 'sb-red' : 'sb-amber';

    const expDate = drv.package_expires_at ? new Date(drv.package_expires_at) : null;
    const isSubActive = Boolean(expDate && expDate > now);

    const safePayId = escapeHTML(p.id);
    const safeName = escapeHTML(prof.full_name || 'Rider');
    const safePhone = escapeHTML(prof.phone || '');
    const safeTrx = escapeHTML(p.bkash_trx_id || 'N/A');
    const safeStatus = escapeHTML(p.status || 'pending');
    const safeTime = p.submitted_at ? escapeHTML(new Date(p.submitted_at).toLocaleString()) : 'N/A';

    let actionButtons = '';
    if (p.status === 'pending') {
      actionButtons = `
        <div class="btn-row">
          <button class="btn btn-sm btn-success" data-action="approve-payment" data-id="${safePayId}">Approve (+7d)</button>
          <button class="btn btn-sm btn-danger" data-action="reject-payment" data-id="${safePayId}">Reject</button>
        </div>
      `;
    } else if (p.status === 'approved') {
      actionButtons = isSubActive
        ? `<button class="btn btn-sm btn-danger" data-action="sub-off" data-id="${safePayId}">Off Sub</button>`
        : `<button class="btn btn-sm btn-success" data-action="sub-on" data-id="${safePayId}">On Sub (+7d)</button>`;
    } else {
      actionButtons = `<button class="btn btn-sm btn-success" data-action="sub-on" data-id="${safePayId}">On Sub (+7d)</button>`;
    }

    return `
      <tr>
        <td>${safeTime}</td>
        <td><strong>${safeName}</strong><br/><span class="muted-text">${safePhone}</span></td>
        <td><strong>৳${Number(p.amount) || 150}</strong></td>
        <td>
          <span class="trx-chip">${safeTrx}
            <button class="btn btn-sm btn-white" data-action="copy-trx" data-id="${safePayId}">Copy</button>
          </span>
        </td>
        <td>
          <span class="status-badge ${cls}">${safeStatus}</span>
          ${p.status === 'approved' ? `<div class="muted-text" style="font-size:11px;margin-top:3px;">Pass: ${isSubActive ? 'ON (' + escapeHTML(expDate.toLocaleDateString()) + ')' : 'OFF / Expired'}</div>` : ''}
        </td>
        <td>${actionButtons}</td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="6">কোনো পেমেন্ট রেকর্ড নেই।</td></tr>';
}

function copyTrx(trx) {
  navigator.clipboard.writeText(trx);
  showToast('TrxID কপি হয়েছে: ' + trx);
}

async function approvePaymentRpc(paymentId, decision) {
  if (!confirm(`আপনি কি পেমেন্টটি ${decision} করতে চান?`)) return;
  const { data, error } = await db.rpc('admin_approve_payment', {
    p_payment_id: paymentId,
    p_decision: decision
  });

  if (error || (data && data.success === false)) {
    return showToast('ত্রুটি: ' + (error?.message || data?.message));
  }
  showToast(`পেমেন্ট ${decision} হয়েছে!`);
  loadPayments();
  loadDashboard();
}

async function togglePaymentSubscription(paymentId, driverId, turnOn) {
  const msg = turnOn
    ? 'আপনি কি এই ড্রাইভারের সাপ্তাহিক সাবস্ক্রিপশন চালু (ON +7 Days) করতে চান?'
    : 'আপনি কি এই ড্রাইভারের সাপ্তাহিক সাবস্ক্রিপশন এখনই বন্ধ (OFF) করতে চান?';
  if (!confirm(msg)) return;

  const { data, error } = await db.rpc('admin_toggle_subscription', {
    p_payment_id: paymentId,
    p_driver_id: driverId,
    p_turn_on: Boolean(turnOn)
  });

  if (error || (data && data.success === false)) {
    return showToast('সাবস্ক্রিপশন আপডেট ব্যর্থ: ' + (error?.message || data?.message));
  }

  showToast(turnOn ? 'সাবস্ক্রিপশন চালু (ON) করা হয়েছে!' : 'সাবস্ক্রিপশন বন্ধ (OFF) করা হয়েছে!');
  loadPayments();
  loadDashboard();
}

// ============================================================
// 7. RIDES & DISPATCH MONITOR (WITH CONTACT EMAILS)
// ============================================================
async function loadRides() {
  showTableLoader('rides-tbody', 7, 'রাইড তালিকা লোড হচ্ছে...');
  await cacheProfiles();
  const status = document.getElementById('ride-status-filter').value;
  let query = db.from('rides').select('*').order('created_at', { ascending: false }).limit(100);
  if (status !== 'all') query = query.eq('status', status);

  const [ridesRes, drvRes] = await Promise.all([query, db.from('drivers').select('id, user_id, contact_email')]);
  const drvMap = {};
  (drvRes.data || []).forEach((d) => { drvMap[d.id] = d; });

  allRidesMap = {};
  (ridesRes.data || []).forEach((r) => { allRidesMap[r.id] = r; });

  document.getElementById('rides-tbody').innerHTML = (ridesRes.data || []).map((r) => {
    const drvObj = drvMap[r.driver_id] || {};
    const drvUid = drvObj.user_id || r.driver_id;
    const drvProf = allProfilesMap[drvUid] || {};
    const passProf = allProfilesMap[r.passenger_id] || {};
    const ongoing = ['searching', 'accepted', 'arrived', 'ongoing'].includes(r.status);

    const safeRideId = escapeHTML(r.id);
    const safeDriverId = escapeHTML(r.driver_id || '');
    const safePickup = escapeHTML(r.pickup_area || r.pickup_text || '');
    const safeDrop = escapeHTML(r.drop_area || r.drop_text || '');
    const safeCreated = escapeHTML(new Date(r.created_at).toLocaleString());
    const safeOtp = escapeHTML(r.otp || '—');
    const safePassName = escapeHTML(r.passenger_name || passProf.full_name || 'N/A');
    const safePassPhone = escapeHTML(r.passenger_phone || passProf.phone || '');
    const passEmail = (passProf.contact_email || '').trim();
    const passEmailHtml = passEmail
      ? `<div style="font-size:11px;margin-top:2px;"><code>${escapeHTML(passEmail)}</code> <button type="button" class="btn btn-sm btn-white" style="padding:1px 5px;font-size:10px;" data-action="copy-text" data-val="${escapeHTML(passEmail)}">Copy</button></div>`
      : `<div class="text-skipped" style="font-size:11px;">ইমেইল যুক্ত নেই</div>`;

    const safeDrvName = escapeHTML(drvProf.full_name || 'Unassigned');
    const safeDrvPhone = escapeHTML(drvProf.phone || '');
    const drvEmail = (drvObj.contact_email || drvProf.contact_email || '').trim();
    const drvEmailHtml = r.driver_id
      ? (drvEmail
        ? `<div style="font-size:11px;margin-top:2px;"><code>${escapeHTML(drvEmail)}</code></div>`
        : `<div class="text-skipped" style="font-size:11px;">ইমেইল যুক্ত নেই</div>`)
      : '';
    const safeStatus = escapeHTML(r.status || '');

    return `
      <tr>
        <td><strong>${safePickup}</strong> → <strong>${safeDrop}</strong><br/><span class="muted-text">${safeCreated}</span></td>
        <td>${Number(r.distance_km) || 0} km<br/><strong>৳${Number(r.final_fare || r.offered_fare || 0)}</strong></td>
        <td><code>${safeOtp}</code></td>
        <td>${safePassName}<br/><span class="muted-text">${safePassPhone}</span>${passEmailHtml}</td>
        <td>
          ${safeDrvName}<br/>
          <span class="muted-text">${safeDrvPhone}</span>
          ${drvEmailHtml}
          ${r.driver_id ? `<button class="btn btn-sm btn-white" style="margin-top:4px;" data-action="track-driver" data-id="${safeDriverId}">Track Rider</button>` : ''}
        </td>
        <td><span class="status-badge sb-blue">${safeStatus}</span> ${r.rating ? `<br/><small>Rating: ${Number(r.rating)}</small>` : ''}</td>
        <td>
          ${ongoing ? `
            <div class="btn-row">
              <button class="btn btn-sm btn-success" data-action="complete-ride" data-id="${safeRideId}">Complete</button>
              <button class="btn btn-sm btn-danger" data-action="cancel-ride" data-id="${safeRideId}">Cancel</button>
            </div>
          ` : '—'}
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="7">কোনো রাইড পাওয়া যায়নি।</td></tr>';
}

async function forceRideStatus(rideId, driverId, newStatus) {
  if (!confirm(`রাইডটি ${newStatus} করতে চান?`)) return;
  const payload = { status: newStatus };
  if (newStatus === 'completed') payload.completed_at = new Date().toISOString();
  if (newStatus === 'cancelled') payload.cancel_reason = 'Cancelled by Admin';

  await db.from('rides').update(payload).eq('id', rideId);
  if (driverId) await db.from('drivers').update({ active_ride_id: null }).eq('id', driverId);
  showToast(`রাইড ${newStatus} করা হয়েছে`);
  loadRides();
}

// ============================================================
// 8. PASSENGERS, SUPPORT TICKETS, INCIDENT REPORTS & EARNING SHEET
// ============================================================


function togglePassReport(type) {
  document.getElementById('view-passengers')?.classList.toggle('hidden', type !== 'passengers');
  document.getElementById('view-tickets')?.classList.toggle('hidden', type !== 'tickets');
  document.getElementById('view-reports')?.classList.toggle('hidden', type !== 'reports');

  const btnPass = document.getElementById('btn-tab-passengers');
  const btnTkt = document.getElementById('btn-tab-tickets');
  const btnRep = document.getElementById('btn-tab-reports');
  if (btnPass) btnPass.className = `btn btn-sm ${type === 'passengers' ? 'btn-royal' : 'btn-white'}`;
  if (btnTkt) btnTkt.className = `btn btn-sm ${type === 'tickets' ? 'btn-royal' : 'btn-white'}`;
  if (btnRep) btnRep.className = `btn btn-sm ${type === 'reports' ? 'btn-royal' : 'btn-white'}`;
}

async function loadPassengersAndReports() {
  showTableLoader('passengers-tbody', 6, 'যাত্রী তালিকা লোড হচ্ছে...');
  showTableLoader('support-tickets-tbody', 6, 'সাপোর্ট টিকেট লোড হচ্ছে...');

  const [profRes, drvRes, ridesRes, repRes, tktRes] = await Promise.all([
    db.from('profiles').select('*').eq('role', 'passenger'),
    db.from('drivers').select('id, user_id'),
    db.from('rides').select('id, passenger_id, passenger_name, passenger_phone'),
    db.from('reports').select('*').order('created_at', { ascending: false }),
    db.from('support_tickets').select('*').order('created_at', { ascending: false })
  ]);

  const driverUidSet = new Set();
  (drvRes.data || []).forEach((d) => {
    if (d.user_id) driverUidSet.add(d.user_id);
    if (d.id) driverUidSet.add(d.id);
  });

  const purePassengers = (profRes.data || []).filter((p) => !driverUidSet.has(p.id));
  purePassengers.forEach((p) => { allProfilesMap[p.id] = p; });

  const counts = {};
  const rideMap = {};
  (ridesRes.data || []).forEach((r) => {
    counts[r.passenger_id] = (counts[r.passenger_id] || 0) + 1;
    rideMap[r.id] = r;
  });

  document.getElementById('passengers-tbody').innerHTML = purePassengers.map((p) => {
    const safeId = escapeHTML(p.id);
    const safeName = escapeHTML(p.full_name || 'N/A');
    const safePhone = escapeHTML(p.phone || 'N/A');
    const rawEmail = (p.contact_email || '').trim();
    const safeEmail = escapeHTML(rawEmail);
    const currentStatus = (p.status || 'active').toLowerCase();
    const isSuspended = currentStatus === 'suspended';

    const emailCell = rawEmail
      ? `<code>${safeEmail}</code> <button type="button" class="btn btn-sm btn-white" style="padding:2px 7px;font-size:11px;" data-action="copy-text" data-val="${safeEmail}">Copy</button>`
      : `<span class="text-skipped">ইমেইল যুক্ত নেই</span>`;

    return `
      <tr>
        <td><strong>${safeName}</strong></td>
        <td>${safePhone}</td>
        <td>${emailCell}</td>
        <td>${Number(counts[p.id]) || 0} টি রাইড</td>
        <td>
          <span class="status-badge ${isSuspended ? 'sb-red' : 'sb-green'}"
            style="display:inline-flex;align-items:center;justify-content:center;min-width:86px;height:28px;">
            ${escapeHTML(currentStatus)}
          </span>
        </td>
        <td style="text-align:right;">
          <div class="btn-row" style="justify-content:flex-end;gap:8px;flex-wrap:nowrap;">
            <button class="btn btn-sm ${isSuspended ? 'btn-success' : 'btn-danger'}"
              style="min-width:96px;height:32px;display:inline-flex;align-items:center;justify-content:center;"
              data-action="toggle-passenger-status" data-id="${safeId}">
              ${isSuspended ? 'Activate' : 'Suspend'}
            </button>
            <button class="btn btn-sm btn-white"
              style="min-width:96px;height:32px;display:inline-flex;align-items:center;justify-content:center;"
              data-action="reset-passenger-pass" data-id="${safeId}">
              Reset Pass
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="6">কোনো যাত্রী পাওয়া যায়নি।</td></tr>';

  // সাপোর্ট টিকেট টেবিল ও ওপেন ব্যাজ কাউন্ট
  const tickets = tktRes.data || [];
  allSupportTicketsMap = {};
  tickets.forEach((t) => { allSupportTicketsMap[t.id] = t; });

  const openTicketsCount = tickets.filter((t) => (t.status || 'open') !== 'resolved').length;
  const badgeEl = document.getElementById('open-tickets-badge');
  if (badgeEl) {
    if (openTicketsCount > 0) {
      badgeEl.textContent = openTicketsCount;
      badgeEl.classList.remove('hidden');
    } else {
      badgeEl.classList.add('hidden');
    }
  }

  const tktTbody = document.getElementById('support-tickets-tbody');
  if (tktTbody) {
    tktTbody.innerHTML = tickets.map((t) => {
      const safeId = escapeHTML(t.id);
      const safeCode = escapeHTML(t.ticket_code || String(t.id).slice(0, 8));
      const safeName = escapeHTML(t.user_name || 'User');
      const safePhone = escapeHTML(t.user_phone || 'N/A');
      const rawEmail = (t.contact_email || '').trim();
      const safeEmail = escapeHTML(rawEmail);
      const safeCat = escapeHTML(t.category || 'General');
      const safeRide = escapeHTML(t.ride_ref || 'N/A');
      const safeDesc = escapeHTML(t.description || '');
      const st = (t.status || 'open').toLowerCase();
      const statusLabel = st === 'resolved' ? 'resolved (সমাধান)' : (st === 'in_progress' ? 'in_progress (চলমান)' : 'open (অপেক্ষমান)');
      const statusCls = st === 'resolved' ? 'sb-green' : (st === 'in_progress' ? 'sb-amber' : 'sb-red');
      const timeStr = t.created_at ? escapeHTML(new Date(t.created_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })) : 'N/A';

      return `
        <tr>
          <td>
            <strong><code>${safeCode}</code></strong><br/>
            <span class="muted-text" style="font-size:11px;">${timeStr}</span>
          </td>
          <td>
            <strong>${safeName}</strong> <span class="muted-text">(${safePhone})</span><br/>
            ${rawEmail ? `<code style="font-size:11px;">${safeEmail}</code>` : '<span class="text-skipped" style="font-size:11px;">ইমেইল যুক্ত নেই</span>'}
          </td>
          <td>
            <span class="status-badge sb-blue">${safeCat}</span><br/>
            <span class="muted-text" style="font-size:11px;">Ride: <code>${safeRide}</code></span>
          </td>
          <td>
            <div class="ticket-desc-preview" title="${safeDesc}">${safeDesc}</div>
            ${t.admin_reply ? '<span class="status-badge sb-green" style="font-size:10px;margin-top:3px;">✓ Replied</span>' : ''}
          </td>
          <td><span class="status-badge ${statusCls}">${statusLabel}</span></td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-sm btn-royal" data-action="open-ticket-modal" data-id="${safeId}">টিকেট হ্যান্ডেল করুন</button>
          </td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="6">কোনো সাপোর্ট টিকেট পাওয়া যায়নি।</td></tr>';
  }

  document.getElementById('reports-tbody').innerHTML = (repRes.data || []).map((rep) => {
    const linkedRide = rep.ride_id ? rideMap[rep.ride_id] : null;
    const passId = rep.reporter_id || rep.passenger_id || linkedRide?.passenger_id || '';
    const passProf = allProfilesMap[passId] || {};
    const passName = passProf.full_name || linkedRide?.passenger_name || 'Passenger';
    const passEmail = (passProf.contact_email || '').trim();
    const rideId = rep.ride_id || 'N/A';

    const subject = `Go Barishal Support - Ride #${rideId}`;
    const body = `Assalamu Alaikum ${passName},\n\nআপনার Go Barishal রাইড (Ride #${rideId}) সংক্রান্ত রিপোর্টটি আমরা পেয়েছি।\nবিষয়: ${rep.reason || 'Support Inquiry'}\n\nআমাদের সাপোর্ট টিম বিষয়টি পর্যালোচনা করছে। সরাসরি সহায়তার জন্য কল করুন: 09638306861।\n\nধন্যবাদান্তে,\nGo Barishal Support`;
    const mailtoHref = `mailto:${encodeURIComponent(passEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

    const emailReplyHtml = passEmail
      ? `<div><code>${escapeHTML(passEmail)}</code> <button type="button" class="btn btn-sm btn-white" style="padding:1px 6px;font-size:10.5px;" data-action="copy-text" data-val="${escapeHTML(passEmail)}">Copy</button></div>
         <a href="${mailtoHref}" class="btn btn-sm btn-royal" style="margin-top:5px;">✉ জিমেইলে উত্তর দিন</a>`
      : `<span class="text-skipped">ইমেইল যুক্ত নেই</span>`;

    return `
      <tr>
        <td>${rep.created_at ? escapeHTML(new Date(rep.created_at).toLocaleString()) : 'N/A'}</td>
        <td><span class="status-badge sb-red">${escapeHTML(rep.report_type || 'Report')}</span></td>
        <td><strong>${escapeHTML(rep.reason || '')}</strong><br/><span class="muted-text">${escapeHTML(rep.details || '')}</span></td>
        <td>Ride: <code>${escapeHTML(rideId)}</code><br/>Driver: <code>${escapeHTML(rep.driver_id || '—')}</code></td>
        <td>${emailReplyHtml}</td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="5">কোনো অভিযোগ রিপোর্ট নেই।</td></tr>';
}

async function setPassengerStatus(passengerId, newStatus) {
  const label = newStatus === 'suspended' ? 'সাসপেন্ড (Suspend)' : 'সক্রিয় (Activate)';
  if (!confirm(`আপনি কি এই যাত্রীকে ${label} করতে চান?`)) return;

  const { error } = await db
    .from('profiles')
    .update({ status: newStatus })
    .eq('id', passengerId);

  if (error) return showToast('স্ট্যাটাস আপডেট ব্যর্থ: ' + error.message);
  showToast(`যাত্রীর স্ট্যাটাস ${newStatus} করা হয়েছে!`);
  loadPassengersAndReports();
}

// ============================================================
// SUPPORT TICKET CONSOLE HANDLERS & AUDIT LOGGING
// ============================================================
function openSupportTicketModal(ticketId) {
  const t = allSupportTicketsMap[ticketId];
  if (!t) return showToast('টিকেট তথ্য পাওয়া যায়নি');

  document.getElementById('tkt-id').value = t.id;
  document.getElementById('tkt-code').textContent = t.ticket_code || String(t.id).slice(0, 8);
  document.getElementById('tkt-category').textContent = t.category || 'General';
  document.getElementById('tkt-user-name').textContent = t.user_name || 'User';
  document.getElementById('tkt-user-phone').textContent = t.user_phone || 'N/A';
  document.getElementById('tkt-ride-ref').textContent = t.ride_ref || 'N/A';
  document.getElementById('tkt-created-at').textContent = t.created_at ? new Date(t.created_at).toLocaleString('en-GB') : '';
  document.getElementById('tkt-description').textContent = t.description || 'কোনো বিবরণ নেই';
  document.getElementById('tkt-status-select').value = t.status || 'open';
  document.getElementById('tkt-admin-reply').value = t.admin_reply || '';

  const email = (t.contact_email || '').trim();
  document.getElementById('tkt-user-email').textContent = email || 'ইমেইল যুক্ত নেই';
  updateTicketGmailLink();

  document.getElementById('ticket-modal').classList.remove('hidden');
}

function closeSupportTicketModal() {
  document.getElementById('ticket-modal')?.classList.add('hidden');
}

function insertTicketQuickReply(tplKey) {
  const ticketId = document.getElementById('tkt-id')?.value;
  const t = allSupportTicketsMap[ticketId] || {};
  const userName = t.user_name || 'সম্মানিত ব্যবহারকারী';
  const rideRef = t.ride_ref ? ` (Ride: ${t.ride_ref})` : '';
  const code = t.ticket_code || '';

  const templates = {
    fare: `Assalamu Alaikum ${userName},\nআপনার সাপোর্ট টিকেট (${code})${rideRef} অনুযায়ী ভাড়া সংক্রান্ত বিষয়টি আমরা যাচাই করে সমন্বয় করেছি। ভবিষ্যতে যেকোনো সহায়তার জন্য আমাদের সাথেই থাকুন। ধন্যবাদ — Go Barishal Support।`,
    warning: `Assalamu Alaikum ${userName},\nআপনার অভিযোগটি (${code})${rideRef} আমরা অত্যন্ত গুরুত্বের সাথে গ্রহণ করেছি। সংশ্লিষ্ট রাইডারকে ইতিমধ্যে আনুষ্ঠানিক সতর্কবার্তা প্রদান করা হয়েছে যাতে ভবিষ্যতে এমন ঘটনার পুনরাবৃত্তি না ঘটে। ধন্যবাদ — Go Barishal Support।`,
    resolved: `Assalamu Alaikum ${userName},\nআপনার সাপোর্ট টিকেট (${code})${rideRef} সংক্রান্ত সমস্যাটির সমাধান সম্পন্ন হয়েছে। অ্যাপে কোনো অসুবিধা হলে সরাসরি হেল্পলাইনে (09638306861) যোগাযোগ করতে পারেন। ধন্যবাদ — Go Barishal Support।`
  };

  const box = document.getElementById('tkt-admin-reply');
  if (box && templates[tplKey]) {
    box.value = templates[tplKey];
    if (tplKey === 'resolved') {
      document.getElementById('tkt-status-select').value = 'resolved';
    }
    updateTicketGmailLink();
  }
}

function updateTicketGmailLink() {
  const ticketId = document.getElementById('tkt-id')?.value;
  const t = allSupportTicketsMap[ticketId] || {};
  const email = (t.contact_email || '').trim();
  const gmailBtn = document.getElementById('tkt-gmail-btn');
  if (!gmailBtn) return;

  if (!email) {
    gmailBtn.classList.add('hidden');
    return;
  }

  const replyText = document.getElementById('tkt-admin-reply')?.value.trim() || '';
  const subject = `Go Barishal Support — Ticket ${t.ticket_code || ''}`;
  const body = replyText || `Assalamu Alaikum ${t.user_name || 'User'},\n\nআপনার Go Barishal সাপোর্ট টিকেট (${t.ticket_code || ''}) পর্যালোচনা করা হয়েছে।\n\nধন্যবাদান্তে,\nGo Barishal Support (09638306861)`;

  gmailBtn.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  gmailBtn.classList.remove('hidden');
}

async function saveSupportTicketReply() {
  const ticketId = document.getElementById('tkt-id')?.value;
  const t = allSupportTicketsMap[ticketId];
  if (!ticketId || !t) return;

  const newStatus = document.getElementById('tkt-status-select').value;
  const adminReply = document.getElementById('tkt-admin-reply').value.trim();
  const saveBtn = document.getElementById('tkt-save-btn');

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'সেভ হচ্ছে...';
  }

  try {
    const nowIso = new Date().toISOString();
    const { error } = await db
      .from('support_tickets')
      .update({
        status: newStatus,
        admin_reply: adminReply || null,
        replied_at: adminReply ? nowIso : t.replied_at,
        updated_at: nowIso
      })
      .eq('id', ticketId);

    if (error) {
      return showToast('❌ টিকেট আপডেট ব্যর্থ: ' + error.message);
    }

    const { data: { session } } = await db.auth.getSession();
    await db.from('system_audit_logs').insert({
      actor_id: session?.user?.id || null,
      action_type: 'support_ticket_reply',
      old_state: { ticket_code: t.ticket_code, status: t.status, admin_reply: t.admin_reply },
      new_state: { ticket_code: t.ticket_code, status: newStatus, admin_reply: adminReply }
    });

    showToast('✅ সাপোর্ট টিকেট আপডেট ও ইউজার অ্যাপে পাঠানো হয়েছে!');
    closeSupportTicketModal();
    await loadPassengersAndReports();
    togglePassReport('tickets');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '✔ Save & Send Update';
    }
  }
}

// ============================================================
// RIDER WEEKLY / MONTHLY EARNING SHEET GENERATOR
// ============================================================
async function openRiderEarningModal(driverId) {
  const drv = allDrivers.find((d) => String(d.id) === String(driverId));
  if (!drv) return showToast('ড্রাইভার তথ্য পাওয়া যায়নি');

  const uid = drv.user_id || drv.id;
  const prof = allProfilesMap[uid] || {};
  const email = (drv.contact_email || prof.contact_email || '').trim();

  document.getElementById('earn-driver-id').value = drv.id;
  document.getElementById('earn-driver-name').textContent = prof.full_name || 'Rider';
  document.getElementById('earn-driver-phone').textContent = prof.phone || 'N/A';
  document.getElementById('earn-driver-email').textContent = email || 'ইমেইল যুক্ত নেই';
  document.getElementById('earn-period-select').value = '7';
  document.getElementById('earning-modal').classList.remove('hidden');

  await recalculateRiderEarningSheet();
}

function closeRiderEarningModal() {
  document.getElementById('earning-modal')?.classList.add('hidden');
}

async function recalculateRiderEarningSheet() {
  const driverId = document.getElementById('earn-driver-id')?.value;
  const days = parseInt(document.getElementById('earn-period-select')?.value || '7', 10);
  const drv = allDrivers.find((d) => String(d.id) === String(driverId));
  if (!drv) return;

  const uid = drv.user_id || drv.id;
  const prof = allProfilesMap[uid] || {};
  const riderName = prof.full_name || 'Rider';
  const riderPhone = prof.phone || 'N/A';
  const riderEmail = (drv.contact_email || prof.contact_email || '').trim();

  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const [ridesRes, ctrlRes] = await Promise.all([
    db.from('rides')
      .select('id, created_at, pickup_area, drop_area, final_fare, offered_fare, status')
      .eq('driver_id', drv.id)
      .eq('status', 'completed')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false }),
    db.from('system_controls').select('pilot_mode, weekly_pass_fee').eq('id', 1).single()
  ]);

  const completedRides = ridesRes.data || [];
  const totalTrips = completedRides.length;
  const grossFare = completedRides.reduce((sum, r) => sum + Number(r.final_fare || r.offered_fare || 0), 0);

  const isPilot = Boolean(ctrlRes.data?.pilot_mode);
  const basePassFee = Number(ctrlRes.data?.weekly_pass_fee ?? 150);
  const passMultiplier = days === 30 ? 4 : 1;
  const passFee = isPilot ? 0 : (basePassFee * passMultiplier);
  const netEarnings = Math.max(0, grossFare - passFee);

  document.getElementById('earn-total-trips').textContent = `${totalTrips} টি`;
  document.getElementById('earn-gross-fare').textContent = `৳${grossFare.toLocaleString()}`;
  document.getElementById('earn-pass-fee').textContent = isPilot ? '৳0 (30-Day Pilot Free)' : `- ৳${passFee.toLocaleString()}`;
  document.getElementById('earn-net-income').textContent = `৳${netEarnings.toLocaleString()}`;

  const periodLabel = days === 7 ? 'Weekly (গত ৭ দিন)' : 'Monthly (গত ৩০ দিন)';
  currentEarningSnapshot = {
    driverId: drv.id,
    riderName,
    riderPhone,
    riderEmail,
    days,
    periodLabel,
    totalTrips,
    grossFare,
    passFee,
    netEarnings,
    rides: completedRides
  };

  const subject = `Go Barishal ${days === 7 ? 'Weekly' : 'Monthly'} Earning Sheet — ${riderName}`;
  const body = `Assalamu Alaikum ${riderName},\n\nআপনার Go Barishal রাইডার আর্নিং সামারি (${periodLabel}):\n• মোট সম্পন্ন ট্রিপ (Completed Trips): ${totalTrips} টি\n• মোট ভাড়া (Gross Fare): ৳${grossFare}\n• উইকলি পাস ফি (Weekly Pass Fee): ৳${passFee}\n• নিট আয় (Net Rider Earnings): ৳${netEarnings}\n\nGoogle Sheet Link (এখানে আপনার আপলোড করা শীটের লিংক পেস্ট করুন): [PASTE_GOOGLE_SHEET_LINK_HERE]\n\nধন্যবাদান্তে,\nGo Barishal Operations`;

  const gmailBtn = document.getElementById('earn-gmail-btn');
  if (gmailBtn) {
    gmailBtn.href = `mailto:${encodeURIComponent(riderEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
}

function downloadRiderEarningCsv() {
  if (!currentEarningSnapshot) return;
  const s = currentEarningSnapshot;
  const rows = [
    ['Go Barishal Rider Earning Statement'],
    ['Rider Name', s.riderName],
    ['Phone', s.riderPhone],
    ['Contact Email', s.riderEmail || 'N/A'],
    ['Period', s.periodLabel],
    ['Total Completed Trips', s.totalTrips],
    ['Gross Fare (BDT)', s.grossFare],
    ['Weekly Pass Fee (BDT)', s.passFee],
    ['Net Rider Earnings (BDT)', s.netEarnings],
    [],
    ['Ride ID', 'Date', 'Pickup', 'Drop', 'Fare (BDT)'],
    ...s.rides.map((r) => [
      r.id,
      r.created_at ? new Date(r.created_at).toLocaleString('en-GB') : '',
      r.pickup_area || '',
      r.drop_area || '',
      Number(r.final_fare || r.offered_fare || 0)
    ])
  ];

  const csvText = rows.map((cols) => cols.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = s.riderName.replace(/\s+/g, '_').toLowerCase();
  a.style.display = 'none';
  a.href = url;
  a.download = `go_barishal_earning_${slug}_${s.days}d_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 250);
  showToast('✅ Earning Sheet CSV ডাউনলোড হয়েছে!');
}

// ============================================================
// 9. FARE, SYSTEM CONTROLS, EMERGENCY & CSV BACKUP
// ============================================================
async function loadSettings() {
  const [setRes, ctrlRes] = await Promise.all([
    db.from('public_settings').select('*').eq('id', 1).single(),
    db.from('system_controls').select('*').eq('id', 1).single()
  ]);

  if (setRes.error || !setRes.data) {
    showToast('সেটিংস লোড ব্যর্থ হয়েছে: ' + (setRes.error?.message || ''));
  } else {
    const data = setRes.data;
    document.getElementById('set-bike-base').value = data.bike_base_fare ?? 25;
    document.getElementById('set-bike-km').value = data.bike_per_km ?? 10;
    document.getElementById('set-bike-min').value = data.bike_min_fare ?? 30;

    document.getElementById('set-cng-base').value = data.cng_base_fare ?? 50;
    document.getElementById('set-cng-km').value = data.cng_per_km ?? 18;
    document.getElementById('set-cng-min').value = data.cng_min_fare ?? 60;

    document.getElementById('set-car-base').value = data.car_base_fare ?? 120;
    document.getElementById('set-car-km').value = data.car_per_km ?? 30;
    document.getElementById('set-car-min').value = data.car_min_fare ?? 150;

    document.getElementById('set-weekly-price').value = data.weekly_pass_price ?? 150;
    document.getElementById('set-bkash-num').value = data.bkash_number || '';
    document.getElementById('set-support-phone').value = data.support_phone || '09638306861';
  }

  const badge = document.getElementById('sys-control-sync-badge');
  if (ctrlRes.error) {
    if (badge) badge.textContent = 'Load Error';
    showToast('System Controls লোড ব্যর্থ: ' + ctrlRes.error.message);
  } else if (ctrlRes.data) {
    const c = ctrlRes.data;
    document.getElementById('ctrl-emergency-mode').checked = Boolean(c.emergency_mode);
    document.getElementById('ctrl-emergency-msg').value = c.emergency_message || '';
    document.getElementById('ctrl-passenger-maint').checked = Boolean(c.passenger_maintenance);
    document.getElementById('ctrl-rider-maint').checked = Boolean(c.rider_maintenance);
    document.getElementById('ctrl-new-rides').checked = c.new_rides_enabled !== false;
    document.getElementById('ctrl-pilot-mode').checked = Boolean(c.pilot_mode);
    document.getElementById('ctrl-commission-pct').value = c.commission_percent ?? 0;
    document.getElementById('ctrl-weekly-fee').value = c.weekly_pass_fee ?? 150;
    if (document.getElementById('ctrl-pilot-end')) {
      document.getElementById('ctrl-pilot-end').value = toLocalDatetimeInput(c.pilot_end_date);
    }
    if (badge) badge.textContent = 'Live Sync ✓';
  }
}

async function saveSystemControls(isAuto = false) {
  const btn = document.getElementById('save-sys-controls-btn');
  const badge = document.getElementById('sys-control-sync-badge');

  if (btn && !isAuto) {
    btn.disabled = true;
    btn.textContent = 'সেভ হচ্ছে...';
  }
  if (badge) badge.textContent = 'Saving...';

  try {
    const { data: { session } } = await db.auth.getSession();
    const pilotEndRaw = document.getElementById('ctrl-pilot-end')?.value;

    const payload = {
      emergency_mode: Boolean(document.getElementById('ctrl-emergency-mode')?.checked),
      emergency_message: document.getElementById('ctrl-emergency-msg')?.value.trim() || 'সিস্টেম জরুরি রক্ষণাবেক্ষণের জন্য সাময়িক বন্ধ আছে।',
      passenger_maintenance: Boolean(document.getElementById('ctrl-passenger-maint')?.checked),
      rider_maintenance: Boolean(document.getElementById('ctrl-rider-maint')?.checked),
      new_rides_enabled: Boolean(document.getElementById('ctrl-new-rides')?.checked),
      pilot_mode: Boolean(document.getElementById('ctrl-pilot-mode')?.checked),
      commission_percent: parseFloat(document.getElementById('ctrl-commission-pct')?.value) || 0,
      weekly_pass_fee: parseFloat(document.getElementById('ctrl-weekly-fee')?.value) || 150,
      pilot_end_date: pilotEndRaw ? new Date(pilotEndRaw).toISOString() : null,
      updated_by: session?.user?.id || null,
      updated_at: new Date().toISOString()
    };

    const { data: updatedRows, error } = await db
      .from('system_controls')
      .update(payload)
      .eq('id', 1)
      .select();

    if (error) {
      if (badge) badge.textContent = 'Sync Error';
      return showToast('❌ System Control সেভ ব্যর্থ: ' + error.message);
    }

    if (!updatedRows || updatedRows.length === 0) {
      const { error: insErr } = await db.from('system_controls').insert({ id: 1, ...payload });
      if (insErr) {
        if (badge) badge.textContent = 'Sync Error';
        return showToast('❌ ইনসার্ট ব্যর্থ: ' + insErr.message);
      }
    }

    await db.from('public_settings').update({ weekly_pass_price: payload.weekly_pass_fee }).eq('id', 1);
    if (badge) badge.textContent = 'Synced ✓';
    showToast(isAuto ? '✅ সুইচ অবস্থা সাথে সাথে সেভ হয়েছে!' : '✅ System Controls সেভ হয়েছে এবং Audit Log-এ রেকর্ড করা হয়েছে!');
  } finally {
    if (btn && !isAuto) {
      btn.disabled = false;
      btn.textContent = 'System Controls সেভ ও লগ করুন';
    }
  }
}

async function exportTableToCsv(tableName) {
  const allowed = ['profiles', 'drivers', 'rides'];
  if (!allowed.includes(tableName)) return;

  showToast(`⏳ ${tableName} ব্যাকআপ তৈরি হচ্ছে...`);
  if (tableName === 'drivers') await cacheProfiles();

  const { data, error } = await db.from(tableName).select('*').limit(5000);
  if (error) return showToast(`❌ ${tableName} ব্যাকআপ ব্যর্থ: ` + error.message);
  if (!data || data.length === 0) return showToast(`⚠️ ${tableName} টেবিলে কোনো ডাটা নেই`);

  const enrichedData = data.map((row) => {
    if (tableName === 'profiles') {
      return { ...row, contact_email: row.contact_email || '' };
    }
    if (tableName === 'drivers') {
      const prof = allProfilesMap[row.user_id] || allProfilesMap[row.id] || {};
      return { ...row, contact_email: row.contact_email || prof.contact_email || '' };
    }
    return row;
  });

  const headers = Object.keys(enrichedData[0]);
  const csvRows = [
    headers.join(','),
    ...enrichedData.map((row) =>
      headers.map((h) => {
        const raw = row[h];
        const val = raw === null || raw === undefined ? '' : (typeof raw === 'object' ? JSON.stringify(raw) : String(raw));
        return `"${val.replace(/"/g, '""')}"`;
      }).join(',')
    )
  ];

  const blob = new Blob(['\uFEFF' + csvRows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateTag = new Date().toISOString().slice(0, 10);
  a.style.display = 'none';
  a.href = url;
  a.download = `go_barishal_${tableName}_${dateTag}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 300);
  showToast(`✅ ${tableName} CSV (${enrichedData.length} rows) ডাউনলোড সম্পন্ন!`);
}

// ============================================================
// 10. ID LOOKUP & PASSWORD RESET MODAL (RPC + CRYPTO TEMP PASS + WHATSAPP)
// ============================================================
let lastResetShareMessage = '';

function generateAutoTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  const arr = new Uint32Array(12);
  window.crypto.getRandomValues(arr);
  let pass = 'GB-';
  for (let i = 0; i < arr.length; i++) {
    pass += chars[arr[i] % chars.length];
  }
  return pass;
}

function fillAutoTempPassword() {
  const passInput = document.getElementById('reset-new-pass');
  if (passInput) {
    passInput.value = generateAutoTempPassword();
  }
}

function formatBdWhatsAppNumber(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('880')) return digits;
  if (digits.startsWith('0')) return '88' + digits;
  if (digits.length === 10 && digits.startsWith('1')) return '880' + digits;
  return digits;
}

function openResetModal() {
  document.getElementById('reset-phone-input').value = '';
  document.getElementById('reset-new-pass').value = generateAutoTempPassword();
  document.getElementById('reset-user-box').classList.add('hidden');
  lastResetShareMessage = '';

  const noteEl = document.getElementById('reset-confirm-note');
  const shareBox = document.getElementById('reset-share-box');
  if (noteEl) noteEl.classList.add('hidden');
  if (shareBox) shareBox.classList.add('hidden');

  document.getElementById('reset-modal').classList.remove('hidden');
}

function closeResetModal() {
  document.getElementById('reset-modal').classList.add('hidden');
}

async function openResetModalForUser(userId, fullName, role, phone) {
  openResetModal();
  document.getElementById('reset-phone-input').value = phone || '';
  document.getElementById('reset-target-uid').value = userId;
  document.getElementById('reset-user-name').textContent = fullName || 'User';
  document.getElementById('reset-user-role').textContent = role;
  document.getElementById('reset-user-email').textContent = 'ইমেইল লোড হচ্ছে...';
  document.getElementById('reset-user-box').classList.remove('hidden');

  if (phone) {
    await findUserByPhone(phone);
  }
}

async function findUserByPhone(prefillPhone) {
  const p_phone = (prefillPhone || document.getElementById('reset-phone-input').value).trim();
  if (!p_phone) return showToast('ফোন নম্বর লিখুন');

  const noteEl = document.getElementById('reset-confirm-note');
  if (noteEl) noteEl.classList.add('hidden');

  const { data, error } = await db.rpc('admin_find_user_by_phone', { p_phone });
  if (error || !data) {
    return showToast('ইউজার পাওয়া যায়নি: ' + (error?.message || 'Not found'));
  }

  const user = Array.isArray(data) ? data[0] : data;
  if (!user || (!user.user_id && !user.id && !user.email)) {
    return showToast('এই ফোন নম্বরে কোনো অ্যাকাউন্ট নেই');
  }

  const targetUid = user.user_id || user.id;
  const isDriverInList = allDrivers.some((d) => (d.user_id || d.id) === targetUid);
  const resolvedRole = isDriverInList ? 'driver' : (user.role || 'user');

  document.getElementById('reset-target-uid').value = targetUid;
  document.getElementById('reset-user-name').textContent = user.full_name || 'N/A';
  document.getElementById('reset-user-role').textContent = resolvedRole;
  document.getElementById('reset-user-email').textContent = user.email || 'N/A';
  fillAutoTempPassword();
  document.getElementById('reset-user-box').classList.remove('hidden');
}

function copyResetEmail() {
  const email = document.getElementById('reset-user-email').textContent;
  navigator.clipboard.writeText(email);
  showToast('Login Email কপি হয়েছে: ' + email);
}

function copyResetShareMessage() {
  if (!lastResetShareMessage) return;
  navigator.clipboard.writeText(lastResetShareMessage);
  showToast('মেসেজ ক্লিপবোর্ডে কপি হয়েছে!');
}

async function submitNewPassword() {
  const p_user_id = document.getElementById('reset-target-uid').value;
  let p_new_password = document.getElementById('reset-new-pass').value.trim();

  if (!p_new_password) {
    p_new_password = generateAutoTempPassword();
    document.getElementById('reset-new-pass').value = p_new_password;
  }

  const userName = (document.getElementById('reset-user-name')?.textContent || 'User').trim();
  const submitBtn = document.getElementById('reset-submit-btn');
  const noteEl = document.getElementById('reset-confirm-note');
  const noteTextEl = document.getElementById('reset-confirm-text');
  const shareBox = document.getElementById('reset-share-box');
  const issuedPassEl = document.getElementById('reset-issued-pass');
  const waBtn = document.getElementById('reset-whatsapp-btn');

  if (!p_user_id) return showToast('আগে ইউজার নির্বাচন করুন');
  if (p_new_password.length < 6) return showToast('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে');

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'আপডেট হচ্ছে...';
  }

  try {
    const { data, error } = await db.rpc('admin_reset_user_password', {
      p_user_id,
      p_new_password
    });

    if (error || !data || data.success === false) {
      if (noteEl) noteEl.classList.add('hidden');
      if (shareBox) shareBox.classList.add('hidden');
      return showToast('পাসওয়ার্ড আপডেট ব্যর্থ: ' + (error?.message || data?.message || 'Unknown error'));
    }

    const syncedPhone = data.phone || (document.getElementById('reset-phone-input')?.value || '').trim();
    const syncedEmail = data.email || `${syncedPhone}@gobarishal.app`;

    if (document.getElementById('reset-phone-input')) {
      document.getElementById('reset-phone-input').value = syncedPhone;
    }
    if (document.getElementById('reset-user-email')) {
      document.getElementById('reset-user-email').textContent = syncedEmail;
    }

    const confirmMsg = `Temporary password set for ${syncedPhone}. The user will be prompted to create a new password immediately upon next login.`;
    if (noteTextEl) noteTextEl.textContent = confirmMsg;
    if (issuedPassEl) issuedPassEl.textContent = `${syncedPhone} | ${p_new_password}`;

    lastResetShareMessage =
      `Go Barishal: Assalamu Alaikum ${userName}, আপনার অ্যাকাউন্টের পাসওয়ার্ড রিসেট করা হয়েছে। Login Mobile: ${syncedPhone} | Temporary Password: ${p_new_password}। নিরাপত্তার জন্য লগইন করার পর নতুন পাসওয়ার্ড সেট করুন। সহায়তা: 09638306861 – Go Barishal Support`;

    const waDigits = formatBdWhatsAppNumber(syncedPhone);
    if (waBtn) {
      waBtn.href = waDigits
        ? `https://wa.me/${waDigits}?text=${encodeURIComponent(lastResetShareMessage)}`
        : `https://wa.me/?text=${encodeURIComponent(lastResetShareMessage)}`;
    }

    if (shareBox) shareBox.classList.remove('hidden');
    if (noteEl) noteEl.classList.remove('hidden');
    showToast(`সফল! ${syncedPhone} এর জন্য অস্থায়ী পাসওয়ার্ড সেট হয়েছে।`);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'পাসওয়ার্ড পরিবর্তন করুন';
    }
  }
}

// ============================================================
// 11. PROMO CODES, SCHEDULED BANNERS & APP NOTICES
// ============================================================
function toLocalDatetimeInput(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 16);
}

function getScheduleStatusHtml(item) {
  const now = Date.now();
  const startMs = item.starts_at ? new Date(item.starts_at).getTime() : 0;
  const endMs = item.expires_at ? new Date(item.expires_at).getTime() : null;

  if (!item.is_active) {
    return '<span class="status-badge sb-amber">Paused</span>';
  }
  if (startMs > now) {
    return `<span class="status-badge sb-blue">Scheduled</span><div class="muted-text" style="font-size:11px;margin-top:2px;">শুরু: ${escapeHTML(new Date(startMs).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}</div>`;
  }
  if (endMs && endMs < now) {
    return `<span class="status-badge sb-red">Expired</span><div class="muted-text" style="font-size:11px;margin-top:2px;">শেষ: ${escapeHTML(new Date(endMs).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}</div>`;
  }
  const endText = endMs ? `শেষ: ${escapeHTML(new Date(endMs).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}` : 'চলমান (No Expiry)';
  return `<span class="status-badge sb-green">Live Now</span><div class="muted-text" style="font-size:11px;margin-top:2px;">${endText}</div>`;
}

function updateAnnouncementBannerPreview(rawUrl) {
  const url = (rawUrl || '').trim();
  const stage = document.getElementById('ann-preview-stage');
  const placeholder = document.getElementById('ann-preview-placeholder');
  const img = document.getElementById('ann-preview-img');
  const errBox = document.getElementById('ann-preview-error');
  const dimsBadge = document.getElementById('ann-preview-dims');

  if (!stage || !placeholder || !img || !errBox || !dimsBadge) return;

  if (!url) {
    stage.classList.add('is-empty');
    placeholder.classList.remove('hidden');
    img.classList.add('hidden');
    img.removeAttribute('src');
    errBox.classList.add('hidden');
    dimsBadge.textContent = 'No image URL';
    dimsBadge.className = 'banner-dim-badge';
    return;
  }

  stage.classList.remove('is-empty');
  placeholder.classList.add('hidden');
  errBox.classList.add('hidden');
  dimsBadge.textContent = 'Loading...';
  dimsBadge.className = 'banner-dim-badge';

  img.onload = () => {
    img.classList.remove('hidden');
    errBox.classList.add('hidden');
    dimsBadge.textContent = `Loaded: ${img.naturalWidth} × ${img.naturalHeight} px`;
    dimsBadge.className = 'banner-dim-badge is-loaded';
  };

  img.onerror = () => {
    img.classList.add('hidden');
    errBox.classList.remove('hidden');
    dimsBadge.textContent = 'Failed to load';
    dimsBadge.className = 'banner-dim-badge is-error';
  };

  img.src = url;
}

function editBannerAd(id) {
  const item = cachedAnnouncementsMap[id];
  if (!item) return;

  document.getElementById('banner-edit-id').value = item.id;
  document.getElementById('banner-target').value = item.target_app || 'passenger';
  document.getElementById('banner-label').value = item.title || '';
  document.getElementById('ann-image-url').value = item.image_url || '';
  if (document.getElementById('banner-starts-at')) document.getElementById('banner-starts-at').value = toLocalDatetimeInput(item.starts_at);
  if (document.getElementById('banner-expires-at')) document.getElementById('banner-expires-at').value = toLocalDatetimeInput(item.expires_at);

  const heading = document.getElementById('banner-form-heading');
  const submitBtn = document.getElementById('banner-submit-btn');
  const cancelBtn = document.getElementById('banner-cancel-edit-btn');
  if (heading) heading.textContent = 'ইমেজ ব্যানার এডিট করুন';
  if (submitBtn) submitBtn.textContent = 'ব্যানার আপডেট করুন';
  if (cancelBtn) cancelBtn.classList.remove('hidden');

  updateAnnouncementBannerPreview(item.image_url || '');
  document.getElementById('banner-ad-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resetBannerAdForm() {
  const editIdEl = document.getElementById('banner-edit-id');
  if (editIdEl) editIdEl.value = '';
  document.getElementById('banner-target').value = 'passenger';
  document.getElementById('banner-label').value = '';
  if (document.getElementById('banner-starts-at')) document.getElementById('banner-starts-at').value = '';
  if (document.getElementById('banner-expires-at')) document.getElementById('banner-expires-at').value = '';
  const imgUrlEl = document.getElementById('ann-image-url');
  if (imgUrlEl) imgUrlEl.value = '';

  const heading = document.getElementById('banner-form-heading');
  const submitBtn = document.getElementById('banner-submit-btn');
  const cancelBtn = document.getElementById('banner-cancel-edit-btn');
  if (heading) heading.textContent = 'ইমেজ ব্যানার বিজ্ঞাপন (App Carousel Banner)';
  if (submitBtn) submitBtn.textContent = 'ব্যানার পাবলিশ করুন';
  if (cancelBtn) cancelBtn.classList.add('hidden');

  updateAnnouncementBannerPreview('');
}

async function loadPromotionsAndAds() {
  await Promise.all([loadAnnouncements(), loadPromoCodes()]);
}

async function loadAnnouncements() {
  showTableLoader('banner-ads-tbody', 4, 'ব্যানার লোড হচ্ছে...');
  showTableLoader('announcements-tbody', 4, 'নোটিফিকেশন লোড হচ্ছে...');

  const { data, error } = await db
    .from('app_announcements')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return showToast('লোড ব্যর্থ: ' + error.message);

  cachedAnnouncementsMap = {};
  (data || []).forEach((item) => { cachedAnnouncementsMap[item.id] = item; });

  const targetLabels = {
    passenger: 'Passenger App',
    rider: 'Rider App',
    both: 'Both Apps'
  };

  const bannerItems = (data || []).filter((a) => a.badge_text === 'BANNER_AD' || Boolean(a.image_url));
  const noticeItems = (data || []).filter((a) => a.badge_text !== 'BANNER_AD' && !a.image_url);

  const bannerTbody = document.getElementById('banner-ads-tbody');
  if (bannerTbody) {
    bannerTbody.innerHTML = bannerItems.map((b) => {
      const safeId = escapeHTML(b.id);
      const safeTarget = escapeHTML(targetLabels[b.target_app] || b.target_app || '');
      const safeTitle = escapeHTML(b.title || 'Promo Banner');
      const safeImgUrl = sanitizeUrl(b.image_url);

      return `
        <tr>
          <td>
            <span class="status-badge sb-blue">${safeTarget}</span>
            <div style="margin-top:5px;">${getScheduleStatusHtml(b)}</div>
          </td>
          <td>
            <strong>${safeTitle}</strong>
            ${safeImgUrl ? `<img src="${safeImgUrl}" alt="${safeTitle}" class="ann-thumb-mini" style="width:140px;" />` : ''}
          </td>
          <td>
            <label class="switch-toggle" title="Active / Pause">
              <input type="checkbox" ${b.is_active ? 'checked' : ''} data-toggle-type="announcement" data-id="${safeId}" />
              <span class="switch-slider"></span>
            </label>
          </td>
          <td>
            <div class="btn-row">
              <button class="btn btn-sm btn-white" data-action="edit-banner" data-id="${safeId}">Edit</button>
              <button class="btn btn-sm btn-danger" data-action="delete-ann" data-id="${safeId}">Delete</button>
            </div>
          </td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="4">কোনো ইমেজ ব্যানার বিজ্ঞাপন নেই।</td></tr>';
  }

  document.getElementById('announcements-tbody').innerHTML = noticeItems.map((a) => {
    const safeId = escapeHTML(a.id);
    const safeTarget = escapeHTML(targetLabels[a.target_app] || a.target_app || '');
    const safeBadge = escapeHTML(a.badge_text || 'Notice');
    const safeTitle = escapeHTML(a.title || '');
    const safeMsg = escapeHTML(a.message || '');

    return `
      <tr>
        <td>
          <span class="status-badge sb-blue">${safeTarget}</span>
          <span class="status-badge sb-amber" style="margin-left:4px;">${safeBadge}</span>
          <div style="margin-top:5px;">${getScheduleStatusHtml(a)}</div>
        </td>
        <td>
          <strong>${safeTitle}</strong><br/>
          <span class="muted-text">${safeMsg}</span>
        </td>
        <td>
          <label class="switch-toggle" title="Active / Pause">
            <input type="checkbox" ${a.is_active ? 'checked' : ''} data-toggle-type="announcement" data-id="${safeId}" />
            <span class="switch-slider"></span>
          </label>
        </td>
        <td>
          <button class="btn btn-sm btn-danger" data-action="delete-ann" data-id="${safeId}">Delete</button>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="4">কোনো টেক্সট নোটিফিকেশন নেই।</td></tr>';
}

async function toggleAnnouncement(id, isActive) {
  const { error } = await db.from('app_announcements').update({ is_active: isActive }).eq('id', id);
  if (error) return showToast('আপডেট ব্যর্থ হয়েছে');
  showToast(isActive ? 'বিজ্ঞাপনটি চালু করা হয়েছে' : 'বিজ্ঞাপনটি সাময়িক বন্ধ (Paused) করা হয়েছে');
  loadAnnouncements();
}

async function deleteAnnouncement(id) {
  if (!confirm('আপনি কি এই বিজ্ঞাপনটি স্থায়ীভাবে মুছে ফেলতে চান?')) return;
  const { error } = await db.from('app_announcements').delete().eq('id', id);
  if (error) return showToast('ডিলিট ব্যর্থ হয়েছে');
  showToast('বিজ্ঞাপনটি মুছে ফেলা হয়েছে');
  loadAnnouncements();
}

async function loadPromoCodes() {
  showTableLoader('promos-tbody', 4, 'প্রোমো কোড লোড হচ্ছে...');
  const { data, error } = await db
    .from('promo_codes')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return showToast('প্রোমো কোড লোড ব্যর্থ: ' + error.message);

  allPromosMap = {};
  (data || []).forEach((p) => { allPromosMap[p.id] = p; });

  document.getElementById('promos-tbody').innerHTML = (data || []).map((p) => {
    const discLabel = p.discount_type === 'percent'
      ? `${Number(p.discount_value) || 0}% (Max ৳${Number(p.max_discount) || 0})`
      : `Flat ৳${Number(p.discount_value) || 0}`;

    const maxUses = Number(p.max_uses_per_user ?? 1);
    const isExpired = p.expires_at && new Date(p.expires_at) < new Date();
    const expiryText = p.expires_at
      ? `${isExpired ? 'Expired:' : 'Exp:'} ${escapeHTML(new Date(p.expires_at).toLocaleDateString('en-GB'))}`
      : 'No Expiry';

    const safeId = escapeHTML(p.id);
    const safeCode = escapeHTML(p.code || '');

    return `
      <tr>
        <td>
          <span class="trx-chip">${safeCode}</span><br/>
          <span class="status-badge sb-blue" style="margin-top:4px;">Limit: ${maxUses}/user</span>
        </td>
        <td>
          <strong>${discLabel}</strong><br/>
          <span class="muted-text">Min Fare: ৳${Number(p.min_fare) || 0} • ${expiryText}</span>
        </td>
        <td>
          <label class="switch-toggle" title="Active / Inactive">
            <input type="checkbox" ${p.is_active ? 'checked' : ''} data-toggle-type="promo" data-id="${safeId}" />
            <span class="switch-slider"></span>
          </label>
        </td>
        <td>
          <button class="btn btn-sm btn-danger" data-action="delete-promo" data-id="${safeId}">Delete</button>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="4">কোনো প্রোমো কোড তৈরি করা হয়নি।</td></tr>';
}

async function togglePromoCode(id, isActive) {
  const { error } = await db.from('promo_codes').update({ is_active: isActive }).eq('id', id);
  if (error) return showToast('আপডেট ব্যর্থ হয়েছে');
  showToast(isActive ? 'প্রোমো কোড অ্যাক্টিভ করা হয়েছে' : 'প্রোমো কোড নিষ্ক্রিয় করা হয়েছে');
}

async function deletePromoCode(id) {
  if (!confirm('আপনি কি এই প্রোমো কোডটি মুছে ফেলতে চান?')) return;
  const { error } = await db.from('promo_codes').delete().eq('id', id);
  if (error) return showToast('ডিলিট ব্যর্থ হয়েছে');
  showToast('প্রোমো কোড মুছে ফেলা হয়েছে');
  loadPromoCodes();
}

// ============================================================
// 12. AUTHENTICATED HYBRID MARKETING HUB (SUPABASE + GOOGLE SHEETS)
// ============================================================
function toggleMarketingWorkspace() {
  isMarketingHubOpen = !isMarketingHubOpen;
  const opsView = document.querySelector('.main-panel > .content-body:not(#marketing-workspace-view)');
  const mktView = document.getElementById('marketing-workspace-view');
  const btn = document.getElementById('toggle-marketing-hub-btn');
  const lbl = document.getElementById('gb-hub-btn-label');

  if (!opsView || !mktView) return;

  if (isMarketingHubOpen) {
    opsView.classList.add('hidden');
    mktView.classList.remove('hidden');
    mktView.classList.remove('mkt-screen-animate');
    void mktView.offsetWidth;
    mktView.classList.add('mkt-screen-animate');

    if (btn) btn.classList.add('is-active');
    if (lbl) lbl.textContent = '← Operations CRM';
    loadMarketingHub();
  } else {
    mktView.classList.add('hidden');
    opsView.classList.remove('hidden');
    opsView.classList.remove('mkt-screen-animate');
    void opsView.offsetWidth;
    opsView.classList.add('mkt-screen-animate');

    if (btn) btn.classList.remove('is-active');
    if (lbl) lbl.textContent = 'Marketing Hub';
    refreshCurrentTab();
  }
}

async function loadMarketingHub() {
  const now = Date.now();
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [profRes, ridesRes, payRes, accessToken] = await Promise.all([
    db.from('profiles').select('id, created_at'),
    db.from('rides').select('status, final_fare, offered_fare, created_at'),
    db.from('payments').select('amount, status'),
    getAdminAccessToken()
  ]);

  let sheetData = { campaigns: [], tasks: [] };
  if (MKT_SHEET_API_URL && !MKT_SHEET_API_URL.includes('আপনার_লিংক')) {
    if (!accessToken) {
      showToast('সেশন মেয়াদোত্তীর্ণ হয়েছে, আবার লগইন করুন');
    } else {
      try {
        const sep = MKT_SHEET_API_URL.includes('?') ? '&' : '?';
        const authedUrl = `${MKT_SHEET_API_URL}${sep}access_token=${encodeURIComponent(accessToken)}`;
        const res = await fetch(authedUrl);
        sheetData = await res.json();
      } catch (e) {
        showToast('Google Sheet থেকে ডেটা লোড হতে সমস্যা হয়েছে');
      }
    }
  }

  const profiles = profRes.data || [];
  const rides = ridesRes.data || [];
  const payments = payRes.data || [];
  const campaigns = sheetData.campaigns || [];
  const tasks = sheetData.tasks || [];

  allMktCampaignsMap = {};
  campaigns.forEach((c) => { allMktCampaignsMap[c.id] = c; });

  const weeklyUsers = profiles.filter((p) => p.created_at && p.created_at >= sevenDaysAgo).length;
  const monthlyUsers = profiles.filter((p) => p.created_at && p.created_at >= thirtyDaysAgo).length;

  const completedRides = rides.filter((r) => r.status === 'completed');
  const weeklyRides = completedRides.filter((r) => r.created_at && r.created_at >= sevenDaysAgo).length;
  const monthlyRides = completedRides.filter((r) => r.created_at && r.created_at >= thirtyDaysAgo).length;

  const myPassIncome = payments
    .filter((p) => p.status === 'approved')
    .reduce((s, p) => s + Number(p.amount || 0), 0);

  const riderTotalGmv = completedRides
    .reduce((s, r) => s + Number(r.final_fare || r.offered_fare || 0), 0);

  const totalSpend = campaigns.reduce((s, c) => s + Number(c.spend_bdt || 0), 0);
  const totalClicks = campaigns.reduce((s, c) => s + Number(c.link_clicks || 0), 0);
  const netProfit = myPassIncome - totalSpend;
  const cpa = monthlyUsers > 0 ? Math.round(totalSpend / monthlyUsers) : 0;
  const budgetLeft = Math.max(0, 1000 - totalSpend);

  document.getElementById('mkt-weekly-users').textContent = `+${weeklyUsers}`;
  document.getElementById('mkt-weekly-rides').textContent = `${weeklyRides} টি সম্পন্ন রাইড`;
  document.getElementById('mkt-monthly-users').textContent = `+${monthlyUsers}`;
  document.getElementById('mkt-monthly-rides').textContent = `${monthlyRides} টি সম্পন্ন রাইড`;
  document.getElementById('mkt-total-spend').textContent = `৳${totalSpend.toLocaleString()}`;
  document.getElementById('mkt-budget-rem').textContent = `বাজেট বাকি: ৳${budgetLeft.toLocaleString()}`;

  const passEl = document.getElementById('mkt-pass-profit');
  const roiEl = document.getElementById('mkt-net-roi');
  const gmvEl = document.getElementById('mkt-rider-gmv');
  const cpaEl = document.getElementById('mkt-cpa-ctr');

  if (passEl) passEl.textContent = `৳${myPassIncome.toLocaleString()}`;
  if (roiEl) roiEl.textContent = `নেট লাভ (খরচ বাদে): ৳${netProfit.toLocaleString()}`;
  if (gmvEl) gmvEl.textContent = `৳${riderTotalGmv.toLocaleString()}`;
  if (cpaEl) cpaEl.textContent = `CPA: ৳${cpa} • ক্লিক: ${totalClicks}`;

  const setBar = (txtId, barId, val, max, prefix = '') => {
    const pct = Math.min(100, Math.round((val / max) * 100));
    const txtEl = document.getElementById(txtId);
    const barEl = document.getElementById(barId);
    if (txtEl) txtEl.textContent = `${prefix}${val} / ${prefix}${max}`;
    if (barEl) barEl.style.width = `${pct}%`;
  };
  setBar('target-weekly-user-txt', 'target-weekly-user-bar', weeklyUsers, 50);
  setBar('target-monthly-user-txt', 'target-monthly-user-bar', monthlyUsers, 200);
  setBar('target-monthly-ride-txt', 'target-monthly-ride-bar', monthlyRides, 150);
  setBar('target-budget-txt', 'target-budget-bar', totalSpend, 1000, '৳');

  const doneCount = tasks.filter((t) => t.is_done).length;
  const donePct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
  const progBadge = document.getElementById('mkt-task-progress');
  if (progBadge) progBadge.textContent = `${donePct}% Done (${doneCount}/${tasks.length})`;

  const taskListEl = document.getElementById('marketing-tasks-list');
  if (taskListEl) {
    taskListEl.innerHTML = tasks.map((t) => {
      const safeTaskId = escapeHTML(t.id);
      const safePhase = escapeHTML(t.phase_label || '');
      const safeMetric = escapeHTML(t.target_metric || 'N/A');
      const safeTitle = escapeHTML(t.task_title || '');

      return `
        <label style="display:flex; align-items:flex-start; gap:10px; padding:10px; border:1px solid #E2E8F0; border-radius:10px; background:${t.is_done ? '#F0FDF4' : '#FFFFFF'}; cursor:pointer;">
          <input type="checkbox" ${t.is_done ? 'checked' : ''} data-toggle-type="mkt-task" data-id="${safeTaskId}" style="margin-top:3px; accent-color:#4A148C;" />
          <div style="flex:1;">
            <div style="font-size:11px; font-weight:700; color:#4A148C;">${safePhase} • টার্গেট: ${safeMetric}</div>
            <div style="font-size:13px; font-weight:600; color:${t.is_done ? '#15803D' : '#0F172A'}; text-decoration:${t.is_done ? 'line-through' : 'none'};">${safeTitle}</div>
          </div>
        </label>
      `;
    }).join('');
  }

  const tbody = document.getElementById('marketing-campaigns-tbody');
  if (tbody) {
    tbody.innerHTML = campaigns.map((c) => {
      const safeCampId = escapeHTML(c.id);
      const safeDate = escapeHTML(c.campaign_date || '');
      const safeCampName = escapeHTML(c.campaign_name || '');
      const safePlatform = escapeHTML(c.platform || '');
      const safeNotes = escapeHTML(c.notes || '—');

      return `
        <tr>
          <td>${safeDate}</td>
          <td><strong>${safeCampName}</strong></td>
          <td><span class="status-badge sb-blue">${safePlatform}</span></td>
          <td><strong>৳${Number(c.spend_bdt) || 0}</strong></td>
          <td>Reach: ${Number(c.ad_reach) || 0} • Clicks: ${Number(c.link_clicks) || 0}</td>
          <td class="muted-text">${safeNotes}</td>
          <td><button class="btn btn-sm btn-danger" data-action="delete-mkt-camp" data-id="${safeCampId}">Delete</button></td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="7">Google Sheet-এ এখনো কোনো মার্কেটিং খরচ যোগ করা হয়নি।</td></tr>';
  }
}

async function toggleMarketingTask(id, isDone) {
  try {
    await postToMarketingSheet({ action: 'toggle_task', id, is_done: isDone });
    showToast('Google Sheet-এ টাস্ক আপডেট হয়েছে');
    setTimeout(loadMarketingHub, 600);
  } catch (err) {
    showToast(err.message || 'টাস্ক আপডেট ব্যর্থ হয়েছে');
  }
}

async function deleteMarketingCampaign(id) {
  if (!confirm('Google Sheet থেকে এই রেকর্ডটি মুছে ফেলতে চান?')) return;
  try {
    await postToMarketingSheet({ action: 'delete_campaign', id });
    showToast('রেকর্ড মুছে ফেলা হয়েছে');
    setTimeout(loadMarketingHub, 700);
  } catch (err) {
    showToast(err.message || 'ডিলিট ব্যর্থ হয়েছে');
  }
}

function copyMktAsset(key) {
  const el = document.getElementById(`mkt-asset-${key}`);
  if (!el) return;
  navigator.clipboard.writeText(el.textContent.trim());
  showToast('অ্যাড কপি ক্লিপবোর্ডে কপি হয়েছে!');
}

// ============================================================
// 13. CENTRAL DELEGATED CLICK & CHANGE HANDLERS (NO INLINE DB VALUES)
// ============================================================
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;

  const action = btn.dataset.action;
  const id = btn.dataset.id || '';

  if (action === 'track-driver') {
    trackDriverOnMap(id);
  } else if (action === 'focus-pickup') {
    const ride = allLiveRidesMap[id];
    if (ride && ride.pickup_lat && ride.pickup_lng && fleetMap) {
      fleetMap.setView([Number(ride.pickup_lat), Number(ride.pickup_lng)], 16);
    }
    } else if (action === 'open-ticket-modal') {
    openSupportTicketModal(id);
  } else if (action === 'close-ticket-modal') {
    closeSupportTicketModal();
  } else if (action === 'insert-ticket-tpl') {
    insertTicketQuickReply(btn.dataset.tpl || '');
  } else if (action === 'save-ticket-reply') {
    saveSupportTicketReply();
  } else if (action === 'approve-driver') {
    setDriverStatus(id, 'approved');
  } else if (action === 'reject-driver') {
    setDriverStatus(id, 'rejected');
  } else if (action === 'suspend-driver') {
    setDriverStatus(id, 'suspended');
  } else if (action === 'toggle-verified') {
    toggleDriverVerified(id);
  } else if (action === 'open-earning-sheet') {
    openRiderEarningModal(id);
  } else if (action === 'close-earning-modal') {
    closeRiderEarningModal();
  } else if (action === 'download-earning-csv') {
    downloadRiderEarningCsv();
  } else if (action === 'copy-text') {
    const val = btn.dataset.val || '';
    if (val) {
      navigator.clipboard.writeText(val);
      showToast('কপি হয়েছে: ' + val);
    }
  } else if (action === 'toggle-driver-status') {
    const drv = allDrivers.find((d) => String(d.id) === String(id));
    if (!drv) return;
    setDriverStatus(drv.id, drv.status === 'approved' ? 'suspended' : 'approved');
  } else if (action === 'grant-pass') {
    const drv = allDrivers.find((d) => String(d.id) === String(id));
    if (!drv) return;
    grantWeeklyPass(drv.id, drv.package_expires_at || '');
  } else if (action === 'free-rides') {
    const drv = allDrivers.find((d) => String(d.id) === String(id));
    if (!drv) return;
    updateFreeRides(drv.id, Number(drv.free_rides_left ?? 0));
  } else if (action === 'reset-driver-pass') {
    const drv = allDrivers.find((d) => String(d.id) === String(id));
    if (!drv) return;
    const uid = drv.user_id || drv.id;
    const prof = allProfilesMap[uid] || {};
    openResetModalForUser(uid, prof.full_name || 'Rider', 'driver', prof.phone || '');
  } else if (action === 'copy-trx') {
    const pay = allPaymentsMap[id];
    if (pay && pay.bkash_trx_id) copyTrx(pay.bkash_trx_id);
  } else if (action === 'approve-payment') {
    approvePaymentRpc(id, 'approved');
  } else if (action === 'reject-payment') {
    approvePaymentRpc(id, 'rejected');
  } else if (action === 'sub-on') {
    const pay = allPaymentsMap[id];
    if (pay) togglePaymentSubscription(pay.id, pay.driver_id, true);
  } else if (action === 'sub-off') {
    const pay = allPaymentsMap[id];
    if (pay) togglePaymentSubscription(pay.id, pay.driver_id, false);
  } else if (action === 'complete-ride') {
    const ride = allRidesMap[id];
    if (ride) forceRideStatus(ride.id, ride.driver_id || '', 'completed');
  } else if (action === 'cancel-ride') {
    const ride = allRidesMap[id];
    if (ride) forceRideStatus(ride.id, ride.driver_id || '', 'cancelled');
  } else if (action === 'toggle-passenger-status') {
    const prof = allProfilesMap[id];
    if (!prof) return;
    const next = (prof.status || 'active').toLowerCase() === 'suspended' ? 'active' : 'suspended';
    setPassengerStatus(prof.id, next);
  } else if (action === 'reset-passenger-pass') {
    const prof = allProfilesMap[id];
    if (!prof) return;
    openResetModalForUser(prof.id, prof.full_name || 'Passenger', 'passenger', prof.phone || '');
  } else if (action === 'edit-banner') {
    editBannerAd(id);
  } else if (action === 'delete-ann') {
    deleteAnnouncement(id);
  } else if (action === 'delete-promo') {
    deletePromoCode(id);
  } else if (action === 'delete-mkt-camp') {
    deleteMarketingCampaign(id);
  } else if (action === 'toggle-marketing') {
    toggleMarketingWorkspace();
  } else if (action === 'copy-mkt-asset') {
    copyMktAsset(id);
  } else if (action === 'switch-tab') {
    switchTab(id);
  } else if (action === 'close-reset-modal') {
    closeResetModal();
  } else if (action === 'find-user-phone') {
    findUserByPhone();
  } else if (action === 'copy-reset-email') {
    copyResetEmail();
  } else if (action === 'fill-auto-pass') {
    fillAutoTempPassword();
  } else if (action === 'submit-new-pass') {
    submitNewPassword();
  } else if (action === 'copy-reset-share') {
    copyResetShareMessage();
    } else if (action === 'refresh-devices') {
  loadDevices();
} else if (action === 'ban-device') {
  banDeviceById(id);
} else if (action === 'unban-device') {
  unbanDeviceById(id);
  } else if (action === 'export-csv') {
    if (id === 'all') {
      exportTableToCsv('profiles');
      setTimeout(() => exportTableToCsv('drivers'), 500);
      setTimeout(() => exportTableToCsv('rides'), 1000);
    } else {
      exportTableToCsv(id);
    }
  }
});

document.addEventListener('change', (e) => {
  const drvSelect = e.target.closest('select[data-driver-action-select]');
  if (drvSelect) {
    const action = drvSelect.value;
    const id = drvSelect.dataset.id || '';
    drvSelect.value = '';

    if (action === 'approve-driver') setDriverStatus(id, 'approved');
    else if (action === 'reject-driver') setDriverStatus(id, 'rejected');
    else if (action === 'suspend-driver') setDriverStatus(id, 'suspended');
    else if (action === 'toggle-verified') toggleDriverVerified(id);
    else if (action === 'open-earning-sheet') openRiderEarningModal(id);
    else if (action === 'track-driver') trackDriverOnMap(id);
    else if (action === 'grant-pass') {
      const drv = allDrivers.find((d) => String(d.id) === String(id));
      if (drv) grantWeeklyPass(drv.id, drv.package_expires_at || '');
    } else if (action === 'free-rides') {
      const drv = allDrivers.find((d) => String(d.id) === String(id));
      if (drv) updateFreeRides(drv.id, Number(drv.free_rides_left ?? 0));
    } else if (action === 'reset-driver-pass') {
      const drv = allDrivers.find((d) => String(d.id) === String(id));
      if (drv) {
        const uid = drv.user_id || drv.id;
        const prof = allProfilesMap[uid] || {};
        openResetModalForUser(uid, prof.full_name || 'Rider', 'driver', prof.phone || '');
      }
    }
    return;
  }

  const input = e.target.closest('input[data-toggle-type]');
  if (!input) return;

  const type = input.dataset.toggleType;
  const id = input.dataset.id || '';
  const checked = Boolean(input.checked);

  if (type === 'announcement') {
    toggleAnnouncement(id, checked);
  } else if (type === 'promo') {
    togglePromoCode(id, checked);
  } else if (type === 'mkt-task') {
    toggleMarketingTask(id, checked);
  }
});
document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'tkt-admin-reply') updateTicketGmailLink();
});
async function loadDevices() {
  showTableLoader('devices-tbody', 6, 'ডিভাইস তালিকা লোড হচ্ছে...');
  const { data, error } = await db
    .from('device_registry')
    .select('*')
    .order('first_seen_at', { ascending: false });

  if (error) {
    document.getElementById('devices-tbody').innerHTML =
      `<tr><td colspan="6" style="color:#B91C1C;">ডিভাইস লোড ব্যর্থ: ${escapeHTML(error.message)}</td></tr>`;
    return showToast('ডিভাইস তালিকা লোড ব্যর্থ: ' + error.message);
  }

  allDevicesList = data || [];
  const total = allDevicesList.length;
  const banned = allDevicesList.filter((d) => Boolean(d.is_banned)).length;
  const active = total - banned;

  if (document.getElementById('dev-stat-total')) document.getElementById('dev-stat-total').textContent = total;
  if (document.getElementById('dev-stat-active')) document.getElementById('dev-stat-active').textContent = active;
  if (document.getElementById('dev-stat-banned')) document.getElementById('dev-stat-banned').textContent = banned;

  const badgeEl = document.getElementById('banned-devices-badge');
  if (badgeEl) {
    badgeEl.textContent = banned;
    badgeEl.classList.toggle('hidden', banned === 0);
  }
  renderDevicesTable();
}

function renderDevicesTable() {
  const tbody = document.getElementById('devices-tbody');
  if (!tbody) return;

  const q = (document.getElementById('device-search')?.value || '').trim().toLowerCase();
  const filter = document.getElementById('device-filter')?.value || 'all';

  const rows = allDevicesList.filter((d) => {
    const isBanned = Boolean(d.is_banned);
    if (filter === 'active' && isBanned) return false;
    if (filter === 'banned' && !isBanned) return false;
    if (q && !`${d.device_id || ''} ${d.ban_reason || ''}`.toLowerCase().includes(q)) return false;
    return true;
  });

  tbody.innerHTML = rows.map((d) => {
    const rawId = d.device_id ? String(d.device_id).trim() : '';
    const safeId = escapeHTML(rawId);
    const shortId = rawId
      ? (rawId.length > 16 ? `${rawId.slice(0, 8)}...${rawId.slice(-6)}` : rawId)
      : 'অজানা ডিভাইস';
    const isBanned = Boolean(d.is_banned);
    const reasonText = d.ban_reason ? escapeHTML(d.ban_reason) : '—';
    const firstSeen = d.first_seen_at
      ? escapeHTML(new Date(d.first_seen_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))
      : 'N/A';

    return `
      <tr>
        <td>
          <span class="dev-id-chip" title="${safeId}">
            ${escapeHTML(shortId)}
            ${rawId ? `<button type="button" class="btn btn-sm btn-white" style="padding:1px 6px;font-size:10px;" data-action="copy-text" data-val="${safeId}">Copy</button>` : ''}
          </span>
        </td>
        <td><strong>${Number(d.account_count || 0)}</strong> টি</td>
        <td class="muted-text" style="font-size:12px;">${firstSeen}</td>
        <td><span class="status-badge ${isBanned ? 'sb-red' : 'sb-green'}">${isBanned ? 'ব্যানড' : 'সক্রিয়'}</span></td>
        <td><div class="dev-reason-cell" title="${reasonText}">${reasonText}</div></td>
        <td style="text-align:right;">
          ${rawId
            ? (isBanned
                ? `<button type="button" class="btn btn-sm btn-success" data-action="unban-device" data-id="${safeId}">আনব্যান করুন</button>`
                : `<button type="button" class="btn btn-sm btn-danger" data-action="ban-device" data-id="${safeId}">ব্যান করুন</button>`)
            : '<span class="text-skipped">—</span>'}
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="6">কোনো ডিভাইস পাওয়া যায়নি।</td></tr>';
}

async function banDeviceById(deviceId) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) return showToast('বৈধ device_id পাওয়া যায়নি।');
  const reason = prompt(`ডিভাইসটি (${cleanId.slice(0, 12)}...) ব্যান করার কারণ লিখুন:`, 'স্প্যামিং বা ফেক অ্যাকাউন্ট');
  if (reason === null) return;
  const { error } = await db.from('device_registry').update({ is_banned: true, ban_reason: reason.trim() || 'স্প্যামিং বা ফেক অ্যাকাউন্ট' }).eq('device_id', cleanId);
  if (error) return showToast('❌ ডিভাইস ব্যান ব্যর্থ: ' + error.message);
  showToast('ডিভাইসটি সফলভাবে ব্যান করা হয়েছে।');
  if (document.getElementById('devices-tbody')) await loadDevices();
}

async function unbanDeviceById(deviceId) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) return showToast('বৈধ device_id পাওয়া যায়নি।');
  if (!confirm(`আপনি কি এই ডিভাইসটি (${cleanId.slice(0, 12)}...) আনব্যান করতে চান?`)) return;
  const { error } = await db.from('device_registry').update({ is_banned: false, ban_reason: null }).eq('device_id', cleanId);
  if (error) return showToast('❌ ডিভাইস আনব্যান ব্যর্থ: ' + error.message);
  showToast('ডিভাইসটি আনব্যান করা হয়েছে।');
  if (document.getElementById('devices-tbody')) await loadDevices();
}
function initAdminTurnstile() {
  const container = document.getElementById('cf-turnstile-admin-login');
  if (!container || adminTurnstileWidgetId !== null) return;

  if (typeof window.turnstile === 'undefined') {
    setTimeout(initAdminTurnstile, 250);
    return;
  }

  adminTurnstileWidgetId = window.turnstile.render('#cf-turnstile-admin-login', {
    sitekey: '0x4AAAAAAG8fyIxqDQ55iXDe',
    theme: 'light',
    callback: (token) => {
      adminTurnstileToken = token || '';
    },
    'expired-callback': () => {
      adminTurnstileToken = '';
    },
    'error-callback': () => {
      adminTurnstileToken = '';
    }
  });
}

function resetAdminTurnstile() {
  adminTurnstileToken = '';
  if (adminTurnstileWidgetId !== null && typeof window.turnstile !== 'undefined') {
    window.turnstile.reset(adminTurnstileWidgetId);
  }
}

document.addEventListener('DOMContentLoaded', initAdminTurnstile);
if (document.readyState !== 'loading') initAdminTurnstile();
