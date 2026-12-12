const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function showToast(message, icon = 'check_circle') {
  const region = $('#toastRegion');
  const toast = document.createElement('div');
  toast.className = 'toast';
  const symbol = document.createElement('span');
  symbol.className = 'material-symbols-rounded';
  symbol.textContent = icon;
  const text = document.createElement('span');
  text.textContent = message;
  toast.append(symbol, text);
  region.append(toast);
  window.setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    window.setTimeout(() => toast.remove(), 220);
  }, 2800);
}

const sidebar = $('#sidebar');
$('#menuToggle').addEventListener('click', () => {
  if (window.matchMedia('(max-width: 620px)').matches) {
    const isOpen = sidebar.style.display === 'flex';
    sidebar.style.display = isOpen ? 'none' : 'flex';
    sidebar.style.position = 'fixed';
    sidebar.style.width = 'min(290px, 84vw)';
    sidebar.style.boxShadow = '12px 0 40px #10172b35';
    sidebar.querySelectorAll('.brand-name,.nav-link span:not(.material-symbols-rounded),.sidebar-bottom').forEach(el => el.style.display = '');
  } else {
    document.body.classList.toggle('sidebar-collapsed');
    showToast('Navigation layout toggled', 'menu');
  }
});

$('#themeToggle').addEventListener('click', () => {
  document.body.classList.toggle('dark');
  const dark = document.body.classList.contains('dark');
  $('#themeToggle .material-symbols-rounded').textContent = dark ? 'light_mode' : 'dark_mode';
  localStorage.setItem('devflow-theme', dark ? 'dark' : 'light');
  showToast(`${dark ? 'Dark' : 'Light'} theme enabled`, 'palette');
});
if (localStorage.getItem('devflow-theme') === 'dark') {
  document.body.classList.add('dark');
  $('#themeToggle .material-symbols-rounded').textContent = 'light_mode';
}

const dialog = $('#newProjectDialog');
const openProjectDialog = () => dialog.showModal();
$('#newProjectBtn').addEventListener('click', openProjectDialog);
$('#mobileAddBtn').addEventListener('click', openProjectDialog);
$('#newProjectForm').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = new FormData(form).get('projectName').trim();
  if (!name) return;
  showToast(`Project “${name}” created`, 'folder_special');
  dialog.close();
  form.reset();
});

$('#notificationsBtn').addEventListener('click', () => showToast('You’re all caught up. No new notifications.', 'notifications'));
$('#viewActivityBtn').addEventListener('click', () => showToast('You are viewing the latest workspace activity.', 'history'));
$('#periodSelect').addEventListener('click', () => showToast('Showing project progress for this week.', 'calendar_view_week'));

function activateNav(link) {
  $$('.nav-link').forEach(item => item.classList.toggle('active', item.dataset.page === link.dataset.page));
  $$('.mobile-nav-link').forEach(item => item.classList.remove('active'));
  if (link.classList.contains('mobile-nav-link')) link.classList.add('active');
  const label = link.querySelector('span:last-child')?.textContent || link.textContent.trim();
  if (link.dataset.page && link.dataset.page !== 'overview') showToast(`${label} section selected`, 'navigation');
}
$$('.nav-link').forEach(link => link.addEventListener('click', event => {
  event.preventDefault();
  activateNav(link);
  if (window.matchMedia('(max-width: 620px)').matches) sidebar.style.display = 'none';
}));
$$('.mobile-nav-link').forEach(link => link.addEventListener('click', event => {
  event.preventDefault();
  $$('.mobile-nav-link').forEach(item => item.classList.remove('active'));
  link.classList.add('active');
  showToast(`${link.querySelector('small').textContent} selected`, 'navigation');
}));
$$('[data-page-link]').forEach(link => link.addEventListener('click', () => showToast('Opening all projects', 'workspaces')));

$('#globalSearch').addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    const query = event.currentTarget.value.trim();
    showToast(query ? `Searching workspace for “${query}”` : 'Enter a search term', 'search');
  }
});
$('#globalSearch').addEventListener('input', event => {
  const query = event.currentTarget.value.trim().toLowerCase();
  $$('.project-row').forEach(row => {
    row.style.display = row.textContent.toLowerCase().includes(query) ? 'grid' : 'none';
  });
});

document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    $('#globalSearch').focus();
  }
  if (event.key === 'Escape' && sidebar.style.display === 'flex' && window.matchMedia('(max-width: 620px)').matches) {
    sidebar.style.display = 'none';
  }
});
window.addEventListener('resize', () => {
  if (window.innerWidth > 620) {
    sidebar.style.display = '';
    sidebar.style.position = '';
    sidebar.style.width = '';
    sidebar.style.boxShadow = '';
    sidebar.querySelectorAll('.brand-name,.nav-link span:not(.material-symbols-rounded),.sidebar-bottom').forEach(el => el.style.display = '');
  }
});
