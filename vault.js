// Kho riêng trên trình duyệt. Việc mở khóa không xác minh quyền sở hữu email.
// Không ghi mật khẩu, tên, email, khóa hay hồ sơ chưa mã hóa vào bộ nhớ lâu dài.
const DB_NAME = 'benhvientap-v1';
const STORE = 'accounts';
const ITERATIONS = 600000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const random = size => crypto.getRandomValues(new Uint8Array(size));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const credentialsError = 'Email hoặc mật khẩu chưa đúng, hoặc tài khoản chưa được tạo trên trình duyệt này.';
const duplicateError = 'Email này đã có tài khoản trên trình duyệt này. Hãy đăng nhập.';
const staleError = 'Dữ liệu đã thay đổi ở tab khác. Đăng nhập lại để tải bản mới nhất.';

function storageError(error) {
  if (error?.name === 'QuotaExceededError') {
    return new Error('Trình duyệt hết dung lượng. Hãy giải phóng dung lượng rồi lưu lại.');
  }
  if (error?.name === 'ConstraintError') return new Error(duplicateError);
  return new Error('Không truy cập được bộ nhớ. Hãy cho phép trang lưu dữ liệu trong trình duyệt.');
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onblocked = () => {
      blocked = true;
      reject(new Error('Hãy đóng các tab khác của trang này rồi thử lại.'));
    };
    req.onerror = () => reject(storageError(req.error));
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else resolve(req.result);
    };
  });
}

// Không chờ Web Crypto bên trong transaction. Trình duyệt có thể tự đóng nó.
// Đối chiếu và ghi trong cùng transaction để hai tab không ghi đè lẫn nhau.
async function record(id, next, previousVersion) {
  let db;
  try {
    db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, next ? 'readwrite' : 'readonly');
      const store = tx.objectStore(STORE);
      let value, conflict;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(conflict || storageError(tx.error));
      if (next && !previousVersion) {
        store.add(next, id);
        return;
      }
      const read = store.get(id);
      read.onsuccess = () => {
        value = read.result;
        if (!next) return;
        if (!value || value.version !== previousVersion) {
          conflict = new Error(staleError);
          tx.abort();
        } else {
          store.put(next, id);
        }
      };
    });
  } catch (error) {
    if (error instanceof DOMException || error instanceof TypeError) throw storageError(error);
    throw error;
  } finally {
    db?.close();
  }
}

async function identify(input, password) {
  if (!globalThis.crypto?.subtle || !globalThis.isSecureContext) {
    throw new Error('Hãy mở trang qua HTTPS bằng trình duyệt hỗ trợ Web Crypto.');
  }
  try {
    if (!globalThis.indexedDB) throw new Error();
  } catch {
    throw storageError();
  }
  const email = typeof input === 'string' ? input.trim().normalize('NFC').toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(email)) {
    throw new Error('Hãy nhập địa chỉ email hợp lệ.');
  }
  if (typeof password !== 'string' || !password.trim() || password.length < 8 || password.length > 256) {
    throw new Error('Mật khẩu cần từ 8 đến 256 ký tự và không được chỉ gồm khoảng trắng.');
  }
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(DB_NAME + '\0' + email));
  const id = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  return { id, email };
}

async function derive(password, salt) {
  const source = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt },
    source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

function params(id, { iv, version }) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(DB_NAME + ':' + id + ':' + version) };
}

async function encrypt(id, key, salt, bytes) {
  const next = { salt, version: crypto.randomUUID(), iv: random(12) };
  next.body = await crypto.subtle.encrypt(params(id, next), key, bytes);
  return next;
}

function session(id, key, { salt, version }, { name, email, data }) {
  let pending = Promise.resolve();
  const account = {
    name, email, data,
    save(nextData = account.data) {
      if (!key) return Promise.reject(new Error('Phiên đã đóng. Hãy đăng nhập lại.'));
      let bytes;
      try {
        if (!object(nextData)) throw new Error();
        // Chụp ngay khi gọi hàm, kể cả khi lần lưu trước vẫn đang ghi.
        bytes = encoder.encode(JSON.stringify({ name, email, data: nextData }));
      } catch {
        return Promise.reject(new Error('Dữ liệu hồ sơ không hợp lệ. Bản đã lưu vẫn được giữ nguyên.'));
      }
      const currentKey = key;
      account.data = nextData;
      pending = pending.catch(() => {}).then(async () => {
        const next = await encrypt(id, currentKey, salt, bytes);
        await record(id, next, version);
        version = next.version;
      });
      return pending;
    },
    close() {
      key = null;
      return pending;
    }
  };
  return account;
}

export async function register(inputName, inputEmail, password) {
  const name = typeof inputName === 'string' ? inputName.trim().normalize('NFC').replace(/\s+/gu, ' ') : '';
  if (name.length < 2 || name.length > 80 || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new Error('Tên hiển thị cần từ 2 đến 80 ký tự.');
  }
  const { id, email } = await identify(inputEmail, password);
  const salt = random(16);
  const key = await derive(password, salt);
  const user = { name, email, data: { patients: [], sessions: [], alerts: [], activeId: null } };
  const encrypted = await encrypt(id, key, salt, encoder.encode(JSON.stringify(user)));
  await record(id, encrypted);
  return session(id, key, encrypted, user);
}

export async function login(inputEmail, password) {
  const { id, email } = await identify(inputEmail, password);
  const stored = await record(id);
  if (!stored) throw new Error(credentialsError);
  try {
    const key = await derive(password, stored.salt);
    const plain = await crypto.subtle.decrypt(params(id, stored), key, stored.body);
    const user = JSON.parse(decoder.decode(plain));
    if (user.email !== email || typeof user.name !== 'string' || !object(user.data)) throw new Error();
    return session(id, key, stored, user);
  } catch {
    throw new Error(credentialsError);
  }
}
