// ═══════════════════════════════════════════════
//  مكتب عبدالهادي المليّم | نظام الإدارة  — app.js (v2)
//  يحتاج setup-v2.sql متشغّل في Supabase
// ═══════════════════════════════════════════════

const SUPABASE_URL = 'https://vnjagfnsvgvozxoolljv.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZuamFnZm5zdmdvenhvb29sbGp2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwNjQ2NzgsImV4cCI6MjExMTY0MDY3OH0.F6kFEIvT9QP3lTMLgSiLXDNf-rsyg2wSyoH5gn9xPBs';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentSession = null;
let token = null;             // توكن الجلسة — في الذاكرة فقط
let editingLetterId = null;
let cachedProjects = [];
let importPlan = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])
);

// ───── UI helpers ─────
function toast(msg, type = 'success') {
  const t = document.createElement('div');
  t.className = 'toast ' + (type === 'error' ? 'bg-red-600' : 'bg-green-600');
  t.innerText = msg;
  document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = 0; setTimeout(() => t.remove(), 300); }, 2500);
}
const fmt = n => (Number(n) || 0).toFixed(3);
const today = () => new Date().toISOString().split('T')[0];
const genRef = () => 'L/' + new Date().getFullYear().toString().slice(-2) + '/' + Math.floor(100 + Math.random() * 900);

// ───── استدعاء RPC بالتوكن ─────
async function rpc(fn, args = {}) {
  if (!token) {
    toast('انتهت الجلسة، سجّل الدخول من جديد', 'error');
    return { data: null, error: { message: 'no session' } };
  }
  const res = await sb.rpc(fn, { p_token: token, ...args });
  if (res.error && /انتهت الجلسة/.test(res.error.message || '')) {
    toast('انتهت الجلسة، سجّل الدخول من جديد', 'error');
    setTimeout(() => location.reload(), 1500);
  }
  return res;
}

// ───── Auth ─────
async function login() {
  const email = document.getElementById('loginEmail').value.trim();
  const pass  = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  const btn   = document.getElementById('loginBtn');

  errEl.classList.add('hidden');
  if (!email || !pass) {
    errEl.innerText = 'أدخل البريد وكلمة المرور';
    errEl.classList.remove('hidden');
    return;
  }

  btn.disabled = true;
  btn.innerText = 'جاري الدخول...';

  let data, error;
  try {
    ({ data, error } = await sb.rpc('app_login', { p_email: email, p_pass: pass }));
  } catch (e) {
    error = e;
  }

  btn.disabled = false;
  btn.innerText = 'تسجيل الدخول';

  if (error) {
    errEl.innerText = 'خطأ اتصال: ' + (error.message || error);
    errEl.classList.remove('hidden');
    return;
  }
  if (!data || !data.length) {
    errEl.innerText = 'بيانات الدخول غير صحيحة';
    errEl.classList.remove('hidden');
    return;
  }

  currentSession = data[0];
  token = currentSession.token;
  applyPermissions();
}

function applyPermissions() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('currentUser').innerText = 'مرحباً، ' + currentSession.name;
  document.getElementById('userAvatar').innerText = (currentSession.name || '?').charAt(0);

  const map = [
    { id: 'nav-dashboard', perm: 'perm_dashboard', tab: 'dashboard' },
    { id: 'nav-finance',   perm: 'perm_finance',   tab: 'finance' },
    { id: 'nav-projects',  perm: 'perm_projects',  tab: 'projects' },
    { id: 'nav-letters',   perm: 'perm_letters',   tab: 'letters' },
    { id: 'nav-users',     perm: 'perm_users',     tab: 'users' },
  ];
  let first = null;
  map.forEach(m => {
    const el = document.getElementById(m.id);
    if (currentSession[m.perm]) { el.classList.remove('hidden'); if (!first) first = m.tab; }
    else el.classList.add('hidden');
  });
  if (currentSession.perm_users) injectImportUI();
  if (first) switchTab(first);
}

function switchTab(tab) {
  document.querySelectorAll('[id^="tab-"]').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.sidebar-item').forEach(el => { el.classList.remove('active'); el.classList.add('text-slate-300'); });
  document.getElementById('tab-' + tab).classList.remove('hidden');
  const nav = document.getElementById('nav-' + tab);
  if (nav) { nav.classList.add('active'); nav.classList.remove('text-slate-300'); }
  const titles = { dashboard: 'لوحة التحكم', finance: 'الحسابات', projects: 'المشاريع', letters: 'الكتب والمكاتبات', users: 'إدارة المستخدمين', import: 'استيراد ونسخ احتياطي' };
  document.getElementById('pageTitle').innerText = titles[tab] || '';

  if (tab === 'dashboard') loadDashboard();
  if (tab === 'finance')   loadFinance();
  if (tab === 'projects')  loadProjects();
  if (tab === 'letters')   { showLettersList(); loadLettersList(); }
  if (tab === 'users')     loadUsers();
  if (tab === 'import')    resetImport();
}

async function logout() {
  try { if (token) await sb.rpc('app_logout', { p_token: token }); } catch (e) {}
  token = null;
  currentSession = null;
  location.reload();
}

// ───── Dashboard ─────
async function loadDashboard() {
  const { data: d, error } = await rpc('dash_data');
  if (error || !d) { toast('خطأ في التحميل: ' + (error?.message || ''), 'error'); return; }

  document.getElementById('statIncome').innerText   = fmt(d.income) + ' د.ك';
  document.getElementById('statExpense').innerText  = fmt(d.expense) + ' د.ك';
  document.getElementById('statBalance').innerText  = fmt(Number(d.income) - Number(d.expense)) + ' د.ك';
  document.getElementById('statProjects').innerText = d.active_projects || 0;

  const recent = d.recent_tx || [];
  document.getElementById('recentTransactions').innerHTML = recent.length ? recent.map(t => `
    <div class="flex justify-between py-2 border-b"><span>${esc(t.description || '-')}</span><span class="${t.type === 'income' ? 'text-green-600' : 'text-red-600'} font-bold">${t.type === 'income' ? '+' : '-'} ${fmt(t.amount)}</span></div>
  `).join('') : '<p class="text-slate-400">لا توجد حركات</p>';

  const letters = d.recent_letters || [];
  document.getElementById('recentLetters').innerHTML = letters.length ? letters.map(l => `
    <div class="flex justify-between py-2 border-b"><span>${esc(l.subject || '-')}</span><span class="text-slate-500 text-xs">${esc(l.letter_date || '')}</span></div>
  `).join('') : '<p class="text-slate-400">لا توجد كتب</p>';
}

// ───── Finance ─────
async function loadFinance() {
  document.getElementById('txDate').value = today();
  const { data, error } = await rpc('tx_list');
  if (error) { toast('خطأ في التحميل: ' + error.message, 'error'); return; }
  const tx = data || [];
  const income  = tx.filter(t => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0);
  const expense = tx.filter(t => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0);
  document.getElementById('finIncome').innerText  = fmt(income);
  document.getElementById('finExpense').innerText = fmt(expense);
  document.getElementById('finBalance').innerText = fmt(income - expense);

  const tbody = document.getElementById('txTableBody');
  if (!tx.length) { tbody.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-slate-400">لا توجد حركات</td></tr>'; return; }
  tbody.innerHTML = tx.map(t => `
    <tr class="border-b hover:bg-slate-50">
      <td class="p-3">${esc(t.transaction_date || '')}</td>
      <td class="p-3"><span class="px-2 py-1 rounded text-xs font-bold ${t.type === 'income' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}">${t.type === 'income' ? 'دخل' : 'مصروف'}</span></td>
      <td class="p-3">${esc(t.description || '')}</td>
      <td class="p-3">${esc(t.category || '')}</td>
      <td class="p-3 font-bold ${t.type === 'income' ? 'text-green-600' : 'text-red-600'}">${fmt(t.amount)}</td>
      <td class="p-3"><button onclick="deleteTransaction('${esc(t.id)}')" class="text-red-500 hover:text-red-700">🗑</button></td>
    </tr>`).join('');
}

async function saveTransaction() {
  const desc   = document.getElementById('txDesc').value.trim();
  const amount = parseFloat(document.getElementById('txAmount').value);
  const date   = document.getElementById('txDate').value;
  if (!desc || !amount || !date) { toast('املأ البيان والمبلغ والتاريخ', 'error'); return; }
  const { error } = await rpc('tx_add', {
    p_type:   document.getElementById('txType').value,
    p_desc:   desc,
    p_cat:    document.getElementById('txCat').value.trim(),
    p_amount: amount,
    p_date:   date
  });
  if (error) { toast('خطأ: ' + error.message, 'error'); return; }
  document.getElementById('txDesc').value = '';
  document.getElementById('txCat').value = '';
  document.getElementById('txAmount').value = '';
  toast('تم الحفظ');
  loadFinance();
}

async function deleteTransaction(id) {
  if (!confirm('تأكيد الحذف؟')) return;
  const { error } = await rpc('tx_delete', { p_id: String(id) });
  if (error) toast('خطأ: ' + error.message, 'error');
  else { toast('تم الحذف'); loadFinance(); }
}

// ───── Projects ─────
async function loadProjects() {
  const { data, error } = await rpc('project_list');
  if (error) { toast('خطأ: ' + error.message, 'error'); return; }
  cachedProjects = data || [];
  const tbody = document.getElementById('projectsTableBody');
  if (!cachedProjects.length) { tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-slate-400">لا توجد مشاريع</td></tr>'; return; }
  const statuses = { active: 'نشط', onhold: 'متوقف', done: 'مكتمل' };
  tbody.innerHTML = cachedProjects.map(p => `
    <tr class="border-b hover:bg-slate-50">
      <td class="p-3 font-bold">${esc(p.name)}</td>
      <td class="p-3">${esc(p.client_name || '-')}</td>
      <td class="p-3"><span class="px-2 py-1 rounded text-xs bg-slate-100">${esc(statuses[p.status] || p.status)}</span></td>
      <td class="p-3 font-bold">${fmt(p.contract_value)} د.ك</td>
      <td class="p-3"><button onclick="deleteProject('${esc(p.id)}')" class="text-red-500 hover:text-red-700">🗑</button></td>
    </tr>`).join('');
}

function openProjectModal() { document.getElementById('projectModal').classList.remove('hidden'); }

async function saveProject() {
  const name = document.getElementById('prName').value.trim();
  if (!name) { toast('أدخل اسم المشروع', 'error'); return; }
  const { error } = await rpc('project_add', {
    p_name:   name,
    p_client: document.getElementById('prClient').value.trim(),
    p_budget: parseFloat(document.getElementById('prBudget').value) || 0,
    p_status: document.getElementById('prStatus').value
  });
  if (error) { toast('خطأ: ' + error.message, 'error'); return; }
  document.getElementById('projectModal').classList.add('hidden');
  document.getElementById('prName').value = '';
  document.getElementById('prClient').value = '';
  document.getElementById('prBudget').value = '';
  toast('تم الحفظ');
  loadProjects();
}

async function deleteProject(id) {
  if (!confirm('تأكيد الحذف؟')) return;
  const { error } = await rpc('project_delete', { p_id: String(id) });
  if (error) toast('خطأ: ' + error.message, 'error');
  else { toast('تم الحذف'); loadProjects(); }
}

// ───── Letters ─────
function showLettersList() {
  document.getElementById('lettersListView').classList.remove('hidden');
  document.getElementById('letterEditorView').classList.add('hidden');
}

function newLetter() {
  editingLetterId = null;
  document.getElementById('letterType').value = 'progress';
  document.getElementById('letRef').value = genRef();
  document.getElementById('letDate').value = today();
  document.getElementById('letTo').value = '';
  document.getElementById('letSubject').value = '';
  document.getElementById('letProject').value = '';
  document.getElementById('letBody').value = '';
  document.getElementById('rowsContainer').innerHTML = '';
  addRow();
  changeLetterType();
  document.getElementById('lettersListView').classList.add('hidden');
  document.getElementById('letterEditorView').classList.remove('hidden');
  updatePreview();
}

async function loadLettersList() {
  const { data, error } = await rpc('letter_list');
  if (error) { toast('خطأ: ' + error.message, 'error'); return; }
  const tbody = document.getElementById('lettersTableBody');
  const rows = data || [];
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-slate-400">لا توجد كتب محفوظة</td></tr>'; return; }
  tbody.innerHTML = rows.map(l => `
    <tr class="border-b hover:bg-slate-50">
      <td class="p-3 text-xs">${esc(l.ref_number || '-')}</td>
      <td class="p-3">${esc(l.subject || '-')}</td>
      <td class="p-3">${esc(l.to_person || '-')}</td>
      <td class="p-3 text-xs">${esc(l.letter_date || '')}</td>
      <td class="p-3 flex gap-2">
        <button onclick="openLetter('${esc(l.id)}')" class="text-blue-600 hover:underline text-xs font-bold">فتح</button>
        <button onclick="deleteLetter('${esc(l.id)}')" class="text-red-500 hover:text-red-700 text-xs">🗑</button>
      </td>
    </tr>`).join('');
}

async function openLetter(id) {
  const { data: rows, error } = await rpc('letter_get', { p_id: String(id) });
  const data = rows && rows[0];
  if (error || !data) { toast('خطأ في التحميل', 'error'); return; }
  editingLetterId = id;
  document.getElementById('letterType').value = data.letter_type;
  document.getElementById('letRef').value = data.ref_number || '';
  document.getElementById('letDate').value = data.letter_date || today();
  document.getElementById('letTo').value = data.to_person || '';
  document.getElementById('letSubject').value = data.subject || '';
  document.getElementById('letProject').value = data.project_details || '';
  document.getElementById('letBody').value = data.body || '';
  document.getElementById('rowsContainer').innerHTML = '';
  (data.table_data || []).forEach(r => addRow(r));
  if (!(data.table_data || []).length) addRow();
  changeLetterType();
  document.getElementById('lettersListView').classList.add('hidden');
  document.getElementById('letterEditorView').classList.remove('hidden');
  updatePreview();
}

async function deleteLetter(id) {
  if (!confirm('حذف الكتاب؟')) return;
  const { error } = await rpc('letter_delete', { p_id: String(id) });
  if (error) toast('خطأ: ' + error.message, 'error');
  else { toast('تم الحذف'); loadLettersList(); }
}

async function saveLetter() {
  const rows = [];
  document.querySelectorAll('#rowsContainer .row-item').forEach(r => {
    const name = r.querySelector('.row-name').value.trim();
    if (!name) return;
    rows.push({
      name,
      amount: parseFloat(r.querySelector('.row-amount').value) || 0,
      paid:   parseFloat(r.querySelector('.row-paid').value) || 0,
    });
  });

  const { data: newId, error } = await rpc('letter_save', {
    p_id:      editingLetterId ? String(editingLetterId) : null,
    p_type:    document.getElementById('letterType').value,
    p_ref:     document.getElementById('letRef').value,
    p_date:    document.getElementById('letDate').value,
    p_to:      document.getElementById('letTo').value,
    p_subject: document.getElementById('letSubject').value,
    p_project: document.getElementById('letProject').value,
    p_body:    document.getElementById('letBody').value,
    p_table:   rows
  });
  if (error) { toast('خطأ: ' + error.message, 'error'); return; }
  if (newId) editingLetterId = newId;
  toast('تم الحفظ');
  loadLettersList();
}

function addRow(data = {}) {
  const div = document.createElement('div');
  div.className = 'row-item grid grid-cols-12 gap-1 items-center';
  div.innerHTML = `
    <input class="row-name col-span-5 p-2 border rounded text-sm" placeholder="اسم البند" value="${esc(data.name || '')}" oninput="updatePreview()">
    <input class="row-amount col-span-3 p-2 border rounded text-sm" type="number" step="0.001" placeholder="المبلغ" value="${data.amount || ''}" oninput="updatePreview()">
    <input class="row-paid col-span-3 p-2 border rounded text-sm" type="number" step="0.001" placeholder="المدفوع" value="${data.paid || ''}" oninput="updatePreview()">
    <button onclick="this.parentElement.remove();updatePreview()" class="col-span-1 text-red-500 font-bold">×</button>
  `;
  document.getElementById('rowsContainer').appendChild(div);
  updatePreview();
}

function changeLetterType() {
  const t = document.getElementById('letterType').value;
  const tableSec = document.getElementById('tableSection');
  const printTable = document.getElementById('printTable');
  if (t === 'progress') { tableSec.classList.remove('hidden'); printTable.style.display = 'table'; }
  else { tableSec.classList.add('hidden'); printTable.style.display = 'none'; }
  updatePreview();
}

function updatePreview() {
  document.getElementById('previewRef').textContent = document.getElementById('letRef').value || '—';
  document.getElementById('previewDate').textContent = document.getElementById('letDate').value || '—';
  document.getElementById('previewTo').textContent = document.getElementById('letTo').value || '.....................';
  document.getElementById('previewSubject').textContent = document.getElementById('letSubject').value || '.....................';
  const pvProj = document.getElementById('previewProject');
  const prVal = document.getElementById('letProject').value;
  pvProj.textContent = prVal ? 'المشروع: ' + prVal : '';
  document.getElementById('previewBody').textContent = document.getElementById('letBody').value || '';

  const tbody = document.getElementById('previewTableBody');
  let totalA = 0, totalP = 0;
  const rows = [];
  document.querySelectorAll('#rowsContainer .row-item').forEach((r, i) => {
    const name = r.querySelector('.row-name').value.trim();
    if (!name) return;
    const a = parseFloat(r.querySelector('.row-amount').value) || 0;
    const p = parseFloat(r.querySelector('.row-paid').value) || 0;
    totalA += a; totalP += p;
    rows.push(`<tr><td class="border p-2">${i + 1}</td><td class="border p-2 text-right">${esc(name)}</td><td class="border p-2">${fmt(a)}</td><td class="border p-2">${fmt(p)}</td><td class="border p-2">${fmt(a - p)}</td></tr>`);
  });
  tbody.innerHTML = rows.join('');
  document.getElementById('totalAmount').textContent = fmt(totalA);
  document.getElementById('totalPaid').textContent = fmt(totalP);
  document.getElementById('totalRemaining').textContent = fmt(totalA - totalP);
}

// ───── Users ─────
function openUserModal() { document.getElementById('userModal').classList.remove('hidden'); }

async function saveUser() {
  const name  = document.getElementById('uName').value.trim();
  const email = document.getElementById('uEmail').value.trim();
  const pass  = document.getElementById('uPass').value.trim();

  if (!name || !email || !pass) { toast('املأ كل الحقول', 'error'); return; }
  if (pass.length < 6)          { toast('كلمة المرور 6 أحرف على الأقل', 'error'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('صيغة البريد غير صحيحة', 'error'); return; }

  const { error } = await rpc('app_add_user', {
    n_name: name, n_email: email, n_pass: pass,
    p_dash:  document.getElementById('p_dashboard').checked,
    p_fin:   document.getElementById('p_finance').checked,
    p_proj:  document.getElementById('p_projects').checked,
    p_users: document.getElementById('p_users').checked,
    p_let:   document.getElementById('p_letters').checked
  });

  if (error) { toast('تعذر الحفظ: ' + error.message, 'error'); return; }

  document.getElementById('userModal').classList.add('hidden');
  ['uName', 'uEmail', 'uPass'].forEach(id => document.getElementById(id).value = '');
  toast('تم إضافة المستخدم');
  loadUsers();
}

async function loadUsers() {
  const tbody = document.getElementById('usersTableBody');
  tbody.innerHTML = '<tr><td colspan="4" class="p-6 text-center text-slate-400">جاري التحميل...</td></tr>';

  const { data, error } = await rpc('app_list_users');

  if (error) {
    tbody.innerHTML = `<tr><td colspan="4" class="p-6 text-center text-red-500">خطأ: ${esc(error.message)}</td></tr>`;
    return;
  }
  if (!data || !data.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="p-6 text-center text-slate-400">لا يوجد مستخدمون</td></tr>';
    return;
  }

  tbody.innerHTML = data.map(u => {
    const perms = [];
    if (u.perm_dashboard) perms.push('لوحة');
    if (u.perm_finance)   perms.push('حسابات');
    if (u.perm_projects)  perms.push('مشاريع');
    if (u.perm_letters)   perms.push('مكاتبات');
    if (u.perm_users)     perms.push('مستخدمين');

    const isSelf = u.id === currentSession.id;

    return `<tr class="border-b hover:bg-slate-50">
      <td class="p-3 font-bold">${esc(u.name)}${isSelf ? ' <span class="text-xs text-blue-500 font-normal">(أنت)</span>' : ''}</td>
      <td class="p-3 text-xs" dir="ltr">${esc(u.email)}</td>
      <td class="p-3 text-xs">${perms.join(' · ') || '—'}</td>
      <td class="p-3">${
        isSelf
          ? '<span class="text-slate-300 text-xs">—</span>'
          : `<button onclick="deleteUser('${esc(u.id)}')" class="text-red-500 hover:text-red-700">🗑</button>`
      }</td>
    </tr>`;
  }).join('');
}

async function deleteUser(id) {
  if (!confirm('حذف المستخدم؟')) return;
  const { error } = await rpc('app_delete_user', { u_id: id });
  if (error) {
    toast('خطأ: ' + error.message, 'error');
  } else {
    toast('تم الحذف');
    loadUsers();
  }
}

// ═══════════════════════════════════════════════
//  استيراد ونسخ احتياطي  (تبويب بيتضاف تلقائياً للمدير)
// ═══════════════════════════════════════════════
function injectImportUI() {
  if (document.getElementById('tab-import')) return;

  const nav = document.querySelector('aside nav');
  const btn = document.createElement('button');
  btn.id = 'nav-import';
  btn.className = 'sidebar-item w-full flex items-center gap-3 px-4 py-3 rounded-xl transition text-sm text-slate-300';
  btn.innerHTML = '<span class="text-lg">📥</span> استيراد ونسخ احتياطي';
  btn.onclick = () => switchTab('import');
  nav.appendChild(btn);

  const div = document.createElement('div');
  div.id = 'tab-import';
  div.className = 'hidden';
  div.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="bg-white p-6 rounded-2xl shadow-sm">
        <h3 class="font-bold mb-4 text-[#1E293B]">📥 استيراد بيانات</h3>
        <label class="text-xs font-bold">نوع البيانات (لملفات Excel / CSV)</label>
        <select id="impTarget" class="w-full p-2 mb-3 border rounded-lg bg-slate-50">
          <option value="tx">الحسابات (دخل / مصروف)</option>
          <option value="projects">المشاريع</option>
          <option value="letters">الكتب</option>
        </select>
        <input id="impFile" type="file" accept=".xlsx,.xls,.csv,.json" class="w-full p-2 mb-3 border rounded-lg bg-slate-50 text-sm">
        <div id="impPreview" class="text-sm text-slate-500 mb-3">اختر ملف...</div>
        <button id="impBtn" disabled class="w-full bg-[#1E293B] text-white py-2 rounded-lg font-bold disabled:opacity-40">استيراد</button>
        <div class="text-xs text-slate-500 mt-4 leading-relaxed space-y-1">
          <p>• Excel / CSV: أول صف لازم يكون أسماء الأعمدة، والشيت الأول هو اللي بيتقرا.</p>
          <p>• الحسابات: التاريخ، النوع (دخل/مصروف)، البيان، التصنيف، المبلغ — أو عمودين منفصلين "دخل" و"مصروف".</p>
          <p>• المشاريع: اسم المشروع، العميل، الميزانية، الحالة. الكتب: الرقم، التاريخ، الموجه إليه، الموضوع، التفاصيل، النص.</p>
          <p>• ملف JSON من "تنزيل نسخة احتياطية" بيرجّع الثلاث جداول مرة واحدة.</p>
          <p class="text-amber-600 font-bold">⚠️ الاستيراد بيضيف فوق الموجود — ماتستوردش نفس الملف مرتين.</p>
        </div>
      </div>
      <div class="bg-white p-6 rounded-2xl shadow-sm h-fit">
        <h3 class="font-bold mb-4 text-[#1E293B]">💾 نسخة احتياطية</h3>
        <p class="text-sm text-slate-500 mb-4">تنزيل كل الحسابات والمشاريع والكتب في ملف JSON واحد (بدون بيانات المستخدمين).</p>
        <button id="bkBtn" class="w-full bg-green-600 text-white py-2 rounded-lg font-bold">تنزيل نسخة احتياطية</button>
      </div>
    </div>`;
  document.getElementById('tab-users').parentElement.appendChild(div);

  document.getElementById('impFile').addEventListener('change', onImportFile);
  document.getElementById('impTarget').addEventListener('change', () => {
    if (document.getElementById('impFile').files[0]) onImportFile();
  });
  document.getElementById('impBtn').addEventListener('click', runImport);
  document.getElementById('bkBtn').addEventListener('click', downloadBackup);
}

function resetImport() {
  importPlan = null;
  const f = document.getElementById('impFile');
  if (!f) return;
  f.value = '';
  document.getElementById('impPreview').innerHTML = 'اختر ملف...';
  document.getElementById('impBtn').disabled = true;
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => rej(new Error('تعذر تحميل مكتبة قراءة Excel (تأكد من الإنترنت)'));
    document.head.appendChild(s);
  });
}
async function ensureXLSX() {
  if (window.XLSX) return;
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
}

// ── تطبيع الأسماء والقيم ──
const norm = s => String(s ?? '').trim().toLowerCase()
  .replace(/[\s_\-]+/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
const N = arr => arr.map(norm);

const AL = {
  type:       N(['type', 'النوع', 'نوع الحركة']),
  desc:       N(['description', 'desc', 'البيان', 'الوصف', 'بيان']),
  cat:        N(['category', 'التصنيف', 'الفئة']),
  amount:     N(['amount', 'المبلغ', 'القيمة']),
  date:       N(['transaction_date', 'date', 'التاريخ']),
  incomeCol:  N(['income', 'دخل', 'الدخل', 'إيراد', 'الإيراد', 'إيرادات', 'مدخلات']),
  expenseCol: N(['expense', 'مصروف', 'المصروف', 'مصروفات', 'المصروفات', 'منصرف']),
  pname:      N(['name', 'اسم المشروع', 'المشروع', 'الاسم']),
  client:     N(['client_name', 'client', 'العميل']),
  budget:     N(['contract_value', 'budget', 'الميزانية', 'قيمة العقد']),
  status:     N(['status', 'الحالة']),
  ltype:      N(['letter_type', 'نوع الكتاب']),
  ref:        N(['ref_number', 'ref', 'الرقم', 'رقم الكتاب', 'إشارة']),
  ldate:      N(['letter_date', 'date', 'التاريخ']),
  to:         N(['to_person', 'to', 'الموجه إليه', 'إلى']),
  subject:    N(['subject', 'الموضوع']),
  pdetails:   N(['project_details', 'تفاصيل المشروع']),
  body:       N(['body', 'النص', 'المقدمة', 'نص المقدمة']),
  table:      N(['table_data', 'البنود', 'الجدول'])
};
const INCOME_VALS  = N(['income', 'دخل', 'إيراد', 'إيرادات', 'وارد', 'مدخل', 'مدخلات', 'قبض']);
const EXPENSE_VALS = N(['expense', 'مصروف', 'مصروفات', 'صرف', 'منصرف', 'مدفوع']);

function pick(row, names) {
  for (const k of Object.keys(row)) {
    if (names.includes(norm(k))) {
      const v = row[k];
      if (v !== '' && v != null) return v;
    }
  }
  return '';
}
function toNum(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/٫/g, '.').replace(/[,٬\s]/g, '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
function toDate(v) {
  if (v === '' || v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000)
    return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const s = String(v).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const p = x => String(x).padStart(2, '0');
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (m) return `${m[1]}-${p(m[2])}-${p(m[3])}`;
  m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/);          // يوم/شهر/سنة
  if (m) return `${m[3]}-${p(m[2])}-${p(m[1])}`;
  return '';
}

function mapTx(rows) {
  const out = [];
  for (const r of rows) {
    const description = String(pick(r, AL.desc)).trim();
    const category    = String(pick(r, AL.cat)).trim();
    const date        = toDate(pick(r, AL.date)) || today();
    const typeRaw     = norm(pick(r, AL.type));
    const amount      = toNum(pick(r, AL.amount));
    const add = (type, amt) => out.push({ type, description, category, amount: Math.abs(amt), transaction_date: date });

    if (typeRaw && amount) {
      if (INCOME_VALS.includes(typeRaw)) add('income', amount);
      else if (EXPENSE_VALS.includes(typeRaw)) add('expense', amount);
      continue;
    }
    const inc = toNum(pick(r, AL.incomeCol));
    const exp = toNum(pick(r, AL.expenseCol));
    if (inc > 0) add('income', inc);
    if (exp > 0) add('expense', exp);
  }
  return out;
}

function mapProjects(rows) {
  const map = { [norm('نشط')]: 'active', [norm('متوقف')]: 'onhold', [norm('مكتمل')]: 'done',
                active: 'active', onhold: 'onhold', done: 'done' };
  return rows.map(r => {
    const name = String(pick(r, AL.pname)).trim();
    if (!name) return null;
    return {
      name,
      client_name: String(pick(r, AL.client)).trim(),
      contract_value: toNum(pick(r, AL.budget)),
      status: map[norm(pick(r, AL.status))] || 'active'
    };
  }).filter(Boolean);
}

function mapLetters(rows) {
  const PROG = N(['progress', 'تقرير متابعة', 'تقرير متابعة (بجدول)']);
  const PAY  = N(['payment', 'مطالبة', 'مطالبة مالية', 'مطالبة مالية (بدون جدول)']);
  return rows.map(r => {
    const subject = String(pick(r, AL.subject)).trim();
    const ref     = String(pick(r, AL.ref)).trim();
    if (!subject && !ref) return null;
    const t = norm(pick(r, AL.ltype));
    let td = pick(r, AL.table);
    if (typeof td === 'string') { try { td = JSON.parse(td); } catch (e) { td = []; } }
    return {
      letter_type: PROG.includes(t) ? 'progress' : PAY.includes(t) ? 'payment' : 'general',
      ref_number: ref,
      letter_date: toDate(pick(r, AL.ldate)),
      to_person: String(pick(r, AL.to)).trim(),
      subject,
      project_details: String(pick(r, AL.pdetails)).trim(),
      body: String(pick(r, AL.body)).trim(),
      table_data: Array.isArray(td) ? td : []
    };
  }).filter(Boolean);
}

async function onImportFile() {
  const file = document.getElementById('impFile').files[0];
  const prev = document.getElementById('impPreview');
  const btn  = document.getElementById('impBtn');
  importPlan = null;
  btn.disabled = true;
  if (!file) { prev.innerHTML = 'اختر ملف...'; return; }

  prev.innerHTML = 'جاري قراءة الملف...';
  const target = document.getElementById('impTarget').value;
  let raw = { tx: [], projects: [], letters: [] };
  let headers = [];

  try {
    if (/\.json$/i.test(file.name)) {
      const obj = JSON.parse(await file.text());
      if (Array.isArray(obj)) {
        raw[target] = obj;
        headers = Object.keys(obj[0] || {});
      } else {
        raw.tx       = obj.transactions || obj.tx || [];
        raw.projects = obj.projects || [];
        raw.letters  = obj.letters || [];
      }
    } else {
      await ensureXLSX();
      const wb = /\.csv$/i.test(file.name)
        ? XLSX.read(await file.text(), { type: 'string' })
        : XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
      raw[target] = rows;
      headers = Object.keys(rows[0] || {});
    }
  } catch (e) {
    prev.innerHTML = `<p class="text-red-500">تعذر قراءة الملف: ${esc(e.message)}</p>`;
    return;
  }

  const plan = {
    tx: mapTx(raw.tx),
    projects: mapProjects(raw.projects),
    letters: mapLetters(raw.letters)
  };
  const total = plan.tx.length + plan.projects.length + plan.letters.length;

  if (!total) {
    prev.innerHTML = `<p class="text-red-500 font-bold">مفيش بيانات متعرّف عليها في الملف.</p>
      <p class="text-xs mt-1">الأعمدة اللي لقيتها: ${esc(headers.join('، ') || '—')}</p>
      <p class="text-xs">تأكد من نوع البيانات المختار ومن أسماء الأعمدة.</p>`;
    return;
  }

  const line = s => `<div class="text-xs text-slate-600 border-b py-1">${s}</div>`;
  let html = '';
  if (plan.tx.length) {
    const inc = plan.tx.filter(t => t.type === 'income').length;
    html += `<p>💰 حركات مالية: <b>${plan.tx.length}</b> (دخل ${inc} / مصروف ${plan.tx.length - inc})</p>`;
    html += plan.tx.slice(0, 3).map(t => line(`${esc(t.transaction_date)} · ${t.type === 'income' ? 'دخل' : 'مصروف'} · ${esc(t.description)} · ${fmt(t.amount)}`)).join('');
  }
  if (plan.projects.length) {
    html += `<p class="mt-2">🏗️ مشاريع: <b>${plan.projects.length}</b></p>`;
    html += plan.projects.slice(0, 3).map(p => line(`${esc(p.name)} · ${esc(p.client_name)} · ${fmt(p.contract_value)}`)).join('');
  }
  if (plan.letters.length) {
    html += `<p class="mt-2">📄 كتب: <b>${plan.letters.length}</b></p>`;
    html += plan.letters.slice(0, 3).map(l => line(`${esc(l.ref_number)} · ${esc(l.subject)}`)).join('');
  }
  prev.innerHTML = html;
  importPlan = plan;
  btn.disabled = false;
}

async function runImport() {
  if (!importPlan) return;
  const btn = document.getElementById('impBtn');
  btn.disabled = true;
  btn.innerText = 'جاري الاستيراد...';

  const jobs = [['tx', 'tx_import'], ['projects', 'project_import'], ['letters', 'letter_import']];
  let total = 0;
  try {
    for (const [key, fn] of jobs) {
      const rows = importPlan[key];
      for (let i = 0; i < rows.length; i += 200) {
        const { data, error } = await rpc(fn, { p_rows: rows.slice(i, i + 200) });
        if (error) throw new Error(error.message);
        total += Number(data) || 0;
      }
    }
    toast(`تم استيراد ${total} سجل`);
    resetImport();
  } catch (e) {
    toast('تعذر الاستيراد: ' + e.message + (total ? ` (اتسجل ${total} قبل الخطأ)` : ''), 'error');
    btn.disabled = false;
  }
  btn.innerText = 'استيراد';
}

async function downloadBackup() {
  const { data, error } = await rpc('backup_all');
  if (error) { toast('خطأ: ' + error.message, 'error'); return; }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'backup-' + today() + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
  toast('تم تنزيل النسخة الاحتياطية');
}
