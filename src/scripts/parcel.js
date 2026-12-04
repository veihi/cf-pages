import { limits, MiB, tokenPattern } from '../lib/parcel-limits.js';

async function request(body) {
  const options = { method: 'POST', body };
  if (!(body instanceof FormData)) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch('/api/parcel', options);
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || '取件服务暂时不可用，请稍后重试。');
  }
  return response;
}

function readToken(value) {
  const input = value.trim().toLowerCase();
  return tokenPattern.test(input) ? input : input.match(/#parcel=([a-f0-9]{32})$/)?.[1];
}

function validateFiles(files, textSize = 0) {
  if (files.length > limits.count) throw new Error(`最多添加 ${limits.count} 个文件。`);
  if (files.some(file => file.size > limits.file)) {
    throw new Error(`单个文件不能超过 ${limits.file / MiB} MiB。`);
  }
  if (textSize + files.reduce((total, file) => total + file.size, 0) > limits.total) {
    throw new Error(`文本和文件合计不能超过 ${limits.total / MiB} MiB。`);
  }
}

function initParcel() {
  const root = document.querySelector('[data-parcel]');
  if (!root || root.dataset.ready) return;
  root.dataset.ready = 'true';
  const get = selector => root.querySelector(selector);
  const deposit = get('[data-deposit]');
  const pickup = get('[data-pickup]');
  const code = get('#parcel-code');
  const pickupCode = get('#pickup-code');
  const received = get('[data-received]');
  const receivedText = get('#received-text');
  const depositStatus = get('[data-deposit-status]');
  const pickupStatus = get('[data-pickup-status]');
  const fileFields = get('[data-file-fields]');
  const fileInput = get('#parcel-files');
  const filePicker = get('[data-file-picker]');
  const fileList = get('[data-selected-files]');
  let selectedFiles = [];

  function renderSelectedFiles() {
    const rows = selectedFiles.map((file, index) => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      remove.addEventListener('click', () => {
        selectedFiles.splice(index, 1);
        renderSelectedFiles();
        const nextRow = fileList.children[Math.min(index, selectedFiles.length - 1)];
        (nextRow?.querySelector('button') ?? filePicker).focus();
        depositStatus.textContent = '';
      });
      row.append(name, remove);
      return row;
    });
    fileList.replaceChildren(...rows);
    fileList.hidden = !rows.length;
    filePicker.textContent = rows.length ? '继续添加文件' : '选择文件';
  }

  filePicker.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const addedFiles = Array.from(fileInput.files);
    fileInput.value = '';
    if (!addedFiles.length || fileFields.disabled) return;
    const nextFiles = [...selectedFiles, ...addedFiles];
    try {
      validateFiles(nextFiles);
    } catch (error) {
      depositStatus.textContent = error.message;
      return;
    }
    selectedFiles = nextFiles;
    renderSelectedFiles();
    depositStatus.textContent = '';
  });
  fileInput.hidden = true;
  filePicker.hidden = false;

  function bindForm(form, status, busy, action) {
    const submit = form.querySelector('button[type=submit]');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      status.textContent = busy;
      try {
        await action();
        status.textContent = '';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
  }

  bindForm(deposit, depositStatus, '正在存入…', async () => {
    const data = new FormData();
    const text = get('#parcel-text').value;
    const textSize = new TextEncoder().encode(text).length;
    if (!text && !selectedFiles.length) throw new Error('请填写文本或添加文件。');
    if (textSize > limits.text) throw new Error(`文本不能超过 ${limits.text / MiB} MiB。`);
    validateFiles(selectedFiles, textSize);
    if (text) data.set('text', new Blob([text], { type: 'text/plain' }), 'text.txt');
    for (const file of selectedFiles) data.append('files', file);
    fileFields.disabled = true;
    try {
      const result = await (await request(data)).json();
      code.value = result.token;
      get('[data-deadline]').textContent = '有效至 ' + new Date(result.expiresAt).toLocaleString('zh-CN');
      get('[data-created]').hidden = false;
      selectedFiles = [];
      renderSelectedFiles();
    } finally {
      fileFields.disabled = false;
    }
  });

  bindForm(pickup, pickupStatus, '正在查找…', async () => {
    received.hidden = true;
    const token = readToken(pickupCode.value);
    if (!token) throw new Error('请输入有效的取件码或分享链接。');
    const parcel = await (await request({ token })).json();
    receivedText.value = parcel.text;
    get('[data-text-result]').hidden = !parcel.text;
    const rows = parcel.files.map(file => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = file.name + ' · ' + (file.size < MiB
        ? (file.size / 1024).toFixed(1) + ' KiB'
        : (file.size / MiB).toFixed(1) + ' MiB');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '下载';
      button.setAttribute('aria-label', '下载 ' + file.name);
      button.addEventListener('click', async () => {
        button.disabled = true;
        pickupStatus.textContent = '正在下载…';
        try {
          const response = await request({ token, file: file.index });
          const url = URL.createObjectURL(await response.blob());
          const link = document.createElement('a');
          link.href = url;
          link.download = file.name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          pickupStatus.textContent = '';
        } catch (error) {
          pickupStatus.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      });
      row.append(name, button);
      return row;
    });
    get('[data-file-result]').replaceChildren(...rows);
    received.hidden = false;
  });

  root.addEventListener('click', async event => {
    const kind = event.target.closest('[data-copy]')?.dataset.copy;
    if (!kind) return;
    const field = kind === 'text' ? receivedText : code;
    const status = kind === 'text' ? pickupStatus : depositStatus;
    const value = kind === 'share' ? location.origin + '/#parcel=' + code.value : field.value;
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = '已复制。';
    } catch {
      if (kind === 'share') {
        pickupCode.value = value;
        pickupCode.select();
      } else {
        field.select();
      }
      status.textContent = '请手动复制选中的内容。';
    }
  });

  const shared = location.hash.startsWith('#parcel=') && readToken(location.hash);
  if (shared) pickupCode.value = shared;
}

document.addEventListener('music:navigation', initParcel);
initParcel();
