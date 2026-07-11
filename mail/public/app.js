const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const response = await fetch(`/admin/api/${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function setStatus(element, message, success = false) {
  element.textContent = message || '';
  element.classList.toggle('success', success);
}

function formatTime(timestamp) {
  return new Date(Number(timestamp) * 1000).toLocaleString('zh-CN', { hour12: false });
}

function renderEvents(items) {
  const body = $('events');
  body.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 4;
    cell.className = 'empty';
    cell.textContent = '暂无投递记录';
    row.appendChild(cell);
    body.appendChild(row);
    return;
  }
  items.forEach((item) => {
    const row = document.createElement('tr');
    const values = [
      formatTime(item.createdAt),
      { register: '注册', login: '登录', test: '测试' }[item.purpose] || item.purpose,
      item.recipient,
      item.status === 'accepted' ? '已接受' : `失败 · ${item.errorCode || '未知'}`,
    ];
    values.forEach((value, index) => {
      const cell = document.createElement('td');
      cell.textContent = value;
      if (index === 3) cell.className = item.status === 'accepted' ? 'result-ok' : 'result-error';
      row.appendChild(cell);
    });
    body.appendChild(row);
  });
}

async function load() {
  try {
    const data = await api('status');
    $('loginView').hidden = true;
    $('dashboard').hidden = false;
    $('logout').hidden = false;
    setStatus($('loginStatus'), '');
    $('provider').textContent = data.provider.toUpperCase();
    $('channel').textContent = data.channel;
    $('domains').textContent = data.recipientDomains.join('、');
    $('fromName').value = data.fromName;
    $('fromAddress').value = data.fromAddress;
    renderEvents(data.events || []);
  } catch (error) {
    $('loginView').hidden = false;
    $('dashboard').hidden = true;
    $('logout').hidden = true;
  }
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  setStatus($('loginStatus'), '正在登录…');
  try {
    await api('login', {
      method: 'POST',
      body: JSON.stringify({ password: $('password').value }),
    });
    $('password').value = '';
    await load();
  } catch (error) {
    setStatus($('loginStatus'), error.message);
  } finally {
    button.disabled = false;
  }
});

$('senderForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  setStatus($('senderStatus'), '正在保存…');
  try {
    await api('settings', {
      method: 'POST',
      body: JSON.stringify({
        fromName: $('fromName').value,
        fromAddress: $('fromAddress').value,
      }),
    });
    setStatus($('senderStatus'), '已保存', true);
    await load();
  } catch (error) {
    setStatus($('senderStatus'), error.message);
  } finally {
    button.disabled = false;
  }
});

$('testForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  setStatus($('testStatus'), '正在发送…');
  try {
    await api('test-send', {
      method: 'POST',
      body: JSON.stringify({ email: $('testEmail').value }),
    });
    setStatus($('testStatus'), '已进入邮件投递队列', true);
    await load();
  } catch (error) {
    setStatus($('testStatus'), error.message);
  } finally {
    button.disabled = false;
  }
});

$('refresh').addEventListener('click', load);
$('logout').addEventListener('click', async () => {
  await api('logout', { method: 'POST', body: '{}' }).catch(() => {});
  await load();
});

load();
