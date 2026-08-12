// app.js
// منطق الواجهة الأمامية: يتواصل مع REST API الخاص بالخادم عبر fetch
// لا يعتمد على أي إطار عمل (Framework) خارجي - جافاسكريبت خالص (Vanilla JS)

const API = '/api/tasks';

const els = {
  taskList: document.getElementById('taskList'),
  emptyState: document.getElementById('emptyState'),
  searchInput: document.getElementById('searchInput'),
  filterStatus: document.getElementById('filterStatus'),
  filterPriority: document.getElementById('filterPriority'),
  sortBy: document.getElementById('sortBy'),
  addTaskBtn: document.getElementById('addTaskBtn'),
  taskModal: document.getElementById('taskModal'),
  taskForm: document.getElementById('taskForm'),
  modalTitle: document.getElementById('modalTitle'),
  taskId: document.getElementById('taskId'),
  taskTitle: document.getElementById('taskTitle'),
  taskDescription: document.getElementById('taskDescription'),
  taskDueDate: document.getElementById('taskDueDate'),
  taskPriority: document.getElementById('taskPriority'),
  taskStatus: document.getElementById('taskStatus'),
  errTitle: document.getElementById('errTitle'),
  confirmModal: document.getElementById('confirmModal'),
  confirmDeleteBtn: document.getElementById('confirmDeleteBtn'),
  themeToggle: document.getElementById('themeToggle'),
  toast: document.getElementById('toast'),
  statTotal: document.getElementById('statTotal'),
  statCompleted: document.getElementById('statCompleted'),
  statInProgress: document.getElementById('statInProgress'),
  statOverdue: document.getElementById('statOverdue'),
};

let pendingDeleteId = null;
let debounceTimer = null;

// ---------- أدوات مساعدة ----------

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  els.toast.className = 'toast' + (isError ? ' toast--error' : '');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => (els.toast.hidden = true), 3000);
}

const PRIORITY_LABEL = { high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' };
const STATUS_LABEL = { new: 'جديدة', in_progress: 'قيد التنفيذ', completed: 'مكتملة' };

function formatDate(dateStr) {
  if (!dateStr) return 'بدون تاريخ';
  const d = new Date(dateStr);
  return d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' });
}

function isOverdue(task) {
  if (!task.due_date || task.status === 'completed') return false;
  return new Date(task.due_date) < new Date(new Date().toDateString());
}

// ---------- استدعاءات API ----------

async function apiRequest(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.errors && data.errors.join(' - ')) || 'حدث خطأ غير متوقع';
    throw new Error(msg);
  }
  return data;
}

async function fetchTasks() {
  const params = new URLSearchParams();
  if (els.searchInput.value.trim()) params.set('search', els.searchInput.value.trim());
  if (els.filterStatus.value) params.set('status', els.filterStatus.value);
  if (els.filterPriority.value) params.set('priority', els.filterPriority.value);
  if (els.sortBy.value) params.set('sort', els.sortBy.value);

  try {
    const data = await apiRequest(`${API}?${params.toString()}`);
    renderTasks(data.tasks);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function fetchStats() {
  try {
    const stats = await apiRequest('/api/stats');
    els.statTotal.textContent = stats.total;
    els.statCompleted.textContent = stats.completed;
    els.statInProgress.textContent = stats.in_progress;
    els.statOverdue.textContent = stats.overdue;
  } catch (err) {
    showToast(err.message, true);
  }
}

function refreshAll() {
  fetchTasks();
  fetchStats();
}

// ---------- العرض (Render) ----------

function renderTasks(tasks) {
  els.taskList.innerHTML = '';
  els.emptyState.hidden = tasks.length !== 0;

  for (const task of tasks) {
    const overdue = isOverdue(task);
    const card = document.createElement('article');
    card.className = 'task-card' + (overdue ? ' is-overdue' : '');
    card.dataset.priority = task.priority;

    card.innerHTML = `
      <div class="task-card__top">
        <h3 class="task-card__title ${task.status === 'completed' ? 'is-done' : ''}">${escapeHtml(task.title)}</h3>
      </div>
      ${task.description ? `<p class="task-card__desc">${escapeHtml(task.description)}</p>` : ''}
      <div class="task-card__meta">
        <span class="badge badge--priority-${task.priority}">${PRIORITY_LABEL[task.priority]}</span>
        <span class="badge badge--status-${task.status}">${STATUS_LABEL[task.status]}</span>
        ${overdue ? '<span class="badge badge--overdue">متأخرة</span>' : ''}
      </div>
      <div class="task-card__due">📅 ${formatDate(task.due_date)}</div>
      <div class="task-card__actions">
        <button class="btn--icon" data-edit="${task.id}" title="تعديل">✏️ تعديل</button>
        <button class="btn--icon" data-delete="${task.id}" title="حذف">🗑️ حذف</button>
      </div>
    `;
    els.taskList.appendChild(card);
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ---------- نافذة إضافة/تعديل ----------

function openModal(task = null) {
  els.taskForm.reset();
  els.errTitle.textContent = '';
  if (task) {
    els.modalTitle.textContent = 'تعديل المهمة';
    els.taskId.value = task.id;
    els.taskTitle.value = task.title;
    els.taskDescription.value = task.description || '';
    els.taskDueDate.value = task.due_date ? task.due_date.substring(0, 10) : '';
    els.taskPriority.value = task.priority;
    els.taskStatus.value = task.status;
  } else {
    els.modalTitle.textContent = 'مهمة جديدة';
    els.taskId.value = '';
  }
  els.taskModal.hidden = false;
  els.taskTitle.focus();
}

function closeModal() {
  els.taskModal.hidden = true;
}

async function handleFormSubmit(e) {
  e.preventDefault();
  els.errTitle.textContent = '';

  const title = els.taskTitle.value.trim();
  if (!title) {
    els.errTitle.textContent = 'عنوان المهمة مطلوب';
    return;
  }

  const payload = {
    title,
    description: els.taskDescription.value.trim(),
    due_date: els.taskDueDate.value || null,
    priority: els.taskPriority.value,
    status: els.taskStatus.value,
  };

  const id = els.taskId.value;

  try {
    if (id) {
      await apiRequest(`${API}/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('تم تحديث المهمة بنجاح');
    } else {
      await apiRequest(API, { method: 'POST', body: JSON.stringify(payload) });
      showToast('تمت إضافة المهمة بنجاح');
    }
    closeModal();
    refreshAll();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ---------- الحذف ----------

function openConfirm(id) {
  pendingDeleteId = id;
  els.confirmModal.hidden = false;
}

function closeConfirm() {
  pendingDeleteId = null;
  els.confirmModal.hidden = true;
}

async function confirmDelete() {
  if (!pendingDeleteId) return;

  els.confirmDeleteBtn.disabled = true;
  els.confirmDeleteBtn.textContent = 'جارٍ الحذف...';

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    await apiRequest(`${API}/${pendingDeleteId}`, {
      method: 'DELETE',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    showToast('تم حذف المهمة');
    closeConfirm();
    refreshAll();
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      showToast('الخادم ما يستجيب — تأكد إن الطرفية اللي فيها node شغالة', true);
    } else {
      showToast(err.message, true);
    }
    console.error('Delete error:', err);
  } finally {
    els.confirmDeleteBtn.disabled = false;
    els.confirmDeleteBtn.textContent = 'حذف';
  }
}

// ---------- تفويض الأحداث لبطاقات المهام ----------

els.taskList.addEventListener('click', async (e) => {
  const editId = e.target.closest('[data-edit]')?.dataset.edit;
  const deleteId = e.target.closest('[data-delete]')?.dataset.delete;

  if (editId) {
    try {
      const data = await apiRequest(`${API}?search=`); // نجلب كل المهام ثم نبحث عن المطلوبة
      const task = data.tasks.find((t) => String(t.id) === editId);
      if (task) openModal(task);
    } catch (err) {
      showToast(err.message, true);
    }
  }
  if (deleteId) openConfirm(deleteId);
});

// ---------- الوضع الداكن ----------

function initTheme() {
  const saved = localStorage.getItem('theme');
  const theme = saved || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  els.themeToggle.textContent = theme === 'dark' ? '☀️' : '🌙';
  localStorage.setItem('theme', theme);
}

els.themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

// ---------- ربط الأحداث ----------

els.addTaskBtn.addEventListener('click', () => openModal());
els.taskForm.addEventListener('submit', handleFormSubmit);

document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', closeModal));
document.querySelectorAll('[data-close-confirm]').forEach((el) => el.addEventListener('click', closeConfirm));
els.confirmDeleteBtn.addEventListener('click', confirmDelete);

els.searchInput.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(fetchTasks, 300);
});
els.filterStatus.addEventListener('change', fetchTasks);
els.filterPriority.addEventListener('change', fetchTasks);
els.sortBy.addEventListener('change', fetchTasks);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeModal();
    closeConfirm();
  }
});

// ---------- بدء التشغيل ----------

initTheme();
refreshAll();
