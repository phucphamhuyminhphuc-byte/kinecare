// Khung CTM1 trên USB và Bluetooth có cùng bố cục 20 byte, little endian.
const SERVICE = '03540001-91ce-4ab3-9b1c-37ba7161c442';
const TELEMETRY = '03540002-91ce-4ab3-9b1c-37ba7161c442';
const ESP32 = { usbVendorId: 0x303a, usbProductId: 0x1001 };
const nameOf = type => type === 'usb' ? 'USB' : 'Bluetooth';

export function decodeFrame(bytes) {
  if (bytes?.byteLength !== 20) return null;
  const view = ArrayBuffer.isView(bytes)
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes instanceof ArrayBuffer ? new DataView(bytes) : null;
  if (!view || view.getUint8(0) !== 1) return null;

  const flags = view.getUint8(1);
  const mode = view.getUint8(2);
  const progress = view.getUint8(3);
  const word = offset => view.getUint16(offset, true);
  if (mode > 3 || progress > 100 || Math.max(word(12), word(14), word(16)) > 1800) return null;
  return {
    steps: view.getUint32(4, true),
    stands: word(8), sits: word(10),
    knee: word(12) / 10, thigh: word(14) / 10, calf: word(16) / 10,
    peakG: word(18) / 100,
    sensors: !!(flags & 1), ready: !!(flags & 2),
    notice: !!(flags & 4), alarm: !!(flags & 8),
    demo: !!(flags & 16), checking: !!(flags & 32),
    seated: !!(flags & 64), standing: !!(flags & 128),
    mode, progress
  };
}

export function parseLine(line) {
  if (typeof line !== 'string') return null;
  const match = /^CTM1,([0-9a-fA-F]{40})$/.exec(line.trim());
  if (!match) return null;
  return decodeFrame(Uint8Array.from(match[1].match(/../g), x => parseInt(x, 16)));
}

function isESP(port) {
  const info = port?.getInfo?.();
  return info?.usbVendorId === ESP32.usbVendorId &&
    info.usbProductId === ESP32.usbProductId && port.connected !== false;
}

function errorMessage(error, type) {
  if (error?.name === 'SecurityError' || error?.name === 'NotAllowedError')
    return 'Trình duyệt chưa cấp quyền. Mở trang bằng HTTPS và bấm kết nối để cấp quyền.';
  if (error?.name === 'NotSupportedError')
    return 'Trình duyệt chưa hỗ trợ ' + nameOf(type) + '. Hãy dùng Chrome hoặc Edge.';
  return type === 'usb'
    ? 'Không mở được cổng USB. Kiểm tra dây dữ liệu và đóng Serial Monitor hoặc tab khác đang giữ cổng.'
    : 'Không kết nối được Bluetooth. Kiểm tra chế độ Bluetooth trên bo, đưa thiết bị lại gần rồi thử lại.';
}

export function createDevice({ onState = () => {}, onSample = () => {} } = {}) {
  const serial = globalThis.navigator?.serial;
  const bluetooth = globalThis.navigator?.bluetooth;
  let current = null, cleanup = Promise.resolve();
  let destroyed = false, autoUSB = false, stopped = false, lastPort = null;
  let searchId = 0;

  const active = s => !destroyed && current === s;
  const report = (status, type, message) => {
    if (!destroyed) onState({ status, type, message });
  };

  function watch(s) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (!active(s)) return;
      s.live = false;
      report('stale', s.type, s.hasSample
        ? 'Tạm mất dữ liệu từ thiết bị. Các chỉ số đang ngừng cập nhật.'
        : 'Chưa có dữ liệu CTM1. Kiểm tra chương trình trên ESP32 và kết nối ' + nameOf(s.type) + '.');
    }, s.hasSample ? 4000 : 10000);
  }

  function receive(s, sample) {
    if (!sample || !active(s)) return;
    s.hasSample = true;
    watch(s);
    if (!s.live) {
      s.live = true;
      report('connected', s.type, 'Đang nhận dữ liệu qua ' + nameOf(s.type));
    }
    if (active(s)) onSample(sample);
  }

  // Ngắt phiên cũ ngay, kể cả khi người dùng vẫn đang chọn thiết bị.
  // Chờ trả cổng trước khi mở lại để không giữ khóa SerialPort.
  function retire() {
    const s = current;
    if (!s) return cleanup;
    current = null;
    clearTimeout(s.timer);
    s.device?.removeEventListener('gattserverdisconnected', s.lost);
    s.characteristic?.removeEventListener('characteristicvaluechanged', s.changed);
    cleanup = cleanup.then(async () => {
      if (s.opening) await s.opening.catch(() => {});
      if (s.reader) {
        try { await s.reader.cancel(); } catch {}
        await s.reading;
      }
      if (s.opened) {
        try { await s.port.close(); } catch {}
      }
      if (s.device?.gatt.connected) {
        try { s.device.gatt.disconnect(); } catch {}
      }
    });
    return cleanup;
  }

  async function restoreCable(s) {
    if (!s.fallback || s.hasSample || stopped || destroyed || current) return;
    const epoch = searchId;
    let granted;
    try { granted = await serial.getPorts(); } catch { return; }
    if (epoch !== searchId || destroyed || stopped || current ||
        !granted.includes(s.fallback) || !isESP(s.fallback)) return;
    autoUSB = true;
    await start('usb', () => s.fallback);
  }

  function lost(s) {
    if (!active(s)) return;
    const closing = retire();
    report('idle', s.type, s.type === 'usb'
      ? 'Đã mất kết nối USB. Cắm lại cáp để tiếp tục.'
      : 'Bluetooth bị ngắt. Kiểm tra mã ghép đôi trên OLED và thông báo ghép nối của hệ điều hành.');
    if (s.fallback && !s.hasSample) void closing.then(() => restoreCable(s));
  }

  async function readUSB(s) {
    const decoder = new TextDecoder();
    let pending = '';
    try {
      while (active(s)) {
        const { value, done } = await s.reader.read();
        if (done || !active(s)) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop();
        if (pending.length > 1024) pending = '';
        for (const line of lines) receive(s, parseLine(line));
      }
    } catch {
      // Rút cáp có thể làm read() kết thúc hoặc ném lỗi.
    } finally {
      try { s.reader.releaseLock(); } catch {}
      s.reader = null;
      lost(s);
    }
  }

  async function openUSB(s) {
    await s.port.open({ baudRate: 115200, bufferSize: 4096 });
    s.opened = true;
    if (!active(s)) return;
    if (s.port.setSignals) {
      try { await s.port.setSignals({ dataTerminalReady: true }); } catch {}
    }
    if (!active(s)) return;
    if (!s.port.readable) throw new Error('USB');
    s.reader = s.port.readable.getReader();
    lastPort = s.port;
    watch(s);
    s.reading = readUSB(s);
  }

  async function openBLE(s) {
    s.lost = () => lost(s);
    s.device.addEventListener('gattserverdisconnected', s.lost);
    const server = await s.device.gatt.connect();
    if (!active(s)) return;
    // Windows có thể cần thời gian để người dùng nhập mã trên bo.
    // Không thử tiếp nếu người dùng từ chối hoặc thiết bị đã ngắt.
    const deadline = Date.now() + 35000;
    async function paired(operation) {
      for (;;) {
        if (!active(s) || !server.connected) throw new Error('Disconnected');
        try { return await operation(); }
        catch (error) {
          if (!active(s) || !server.connected || Date.now() >= deadline ||
              !['NetworkError', 'InvalidStateError', 'NotSupportedError'].includes(error.name)) throw error;
          report('connecting','ble','Đợi ghép đôi. Nhập mã trên OLED vào thông báo Bluetooth của hệ điều hành.');
          await new Promise(resolve => setTimeout(resolve, 1200));
        }
      }
    }
    const service = await paired(() => server.getPrimaryService(SERVICE));
    if (!active(s)) return;
    const ch = await paired(() => service.getCharacteristic(TELEMETRY));
    if (!active(s)) return;
    s.characteristic = ch;
    // ESP32 yêu cầu xác thực đọc. Hoàn tất ghép đôi trước khi bật notify
    // để NimBLE không bỏ lỡ lệnh đăng ký trong lúc chờ người dùng nhập mã.
    let initial;
    if (ch.properties?.read !== false && typeof ch.readValue === 'function') {
      report('connecting', 'ble', 'Nếu được hỏi, nhập mã 6 số hiện trên màn hình ESP32.');
      initial = decodeFrame(await paired(() => ch.readValue()));
      if (!active(s)) return;
    }
    s.changed = event => receive(s, decodeFrame(event.target.value));
    ch.addEventListener('characteristicvaluechanged', s.changed);
    await paired(() => ch.startNotifications());
    if (!active(s)) return;
    watch(s);
    if (!s.hasSample && initial) receive(s, initial);
  }

  async function start(type, choose) {
    if (destroyed) return false;
    ++searchId;
    const fallback = type === 'ble' && current?.type === 'usb' && current.live ? current.port : null;
    const prev = retire();
    const s = current = { type, fallback };
    report('connecting', type, 'Đang kết nối ' + nameOf(type) + '…');
    try {
      // requestPort/requestDevice cần được gọi ngay trong thao tác bấm.
      const selected = await choose();
      await prev;
      if (!active(s)) return false;
      if (type === 'usb') {
        s.port = selected;
        s.opening = openUSB(s);
      } else {
        s.device = selected;
        s.opening = openBLE(s);
      }
      await s.opening;
      return active(s);
    } catch (error) {
      if (!active(s)) return false;
      const closing = retire();
      if (error?.name === 'NotFoundError' && !s.port && !s.device)
        report('idle', type, 'Chưa chọn thiết bị ' + nameOf(type) + '.');
      else report('error', type, errorMessage(error, type));
      await closing;
      await restoreCable(s);
      return false;
    }
  }

  function unsupported(type) {
    if (!current) report('unsupported', type, globalThis.isSecureContext === false
      ? 'Cần mở trang bằng HTTPS để truy cập thiết bị.'
      : type === 'usb' ? 'Hãy dùng Chrome hoặc Edge trên máy tính để kết nối USB.'
        : 'Hãy dùng Chrome trên Android hoặc Chrome, Edge trên máy tính có Bluetooth.');
    return false;
  }

  async function connectUSB() {
    if (destroyed) return false;
    if (!serial?.requestPort) return unsupported('usb');
    stopped = false;
    autoUSB = true;
    return start('usb', () => serial.requestPort({ filters: [ESP32] }));
  }

  async function connectBLE() {
    if (destroyed) return false;
    if (!bluetooth?.requestDevice) return unsupported('ble');
    stopped = false;
    autoUSB = false;
    return start('ble', () => bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] }));
  }

  async function autoConnect() {
    if (destroyed || current || stopped || !serial?.getPorts) return false;
    autoUSB = true;
    const id = ++searchId;
    try {
      const ports = (await serial.getPorts()).filter(isESP);
      if (destroyed || current || stopped || id !== searchId || !autoUSB) return false;
      const choice = ports.includes(lastPort) ? lastPort : ports.length === 1 ? ports[0] : null;
      if (choice) return start('usb', () => choice);
      if (ports.length > 1)
        report('idle', 'usb', 'Có nhiều bo ESP32. Bấm kết nối USB để chọn đúng thiết bị.');
    } catch (error) {
      if (id === searchId && !current) report('error', 'usb', errorMessage(error, 'usb'));
    }
    return false;
  }

  const plugged = event => {
    const port = event.port || event.target;
    if (autoUSB && !current && (!port?.getInfo || isESP(port))) void autoConnect();
  };
  const unplugged = event => {
    const port = event.port || event.target;
    if (current?.type === 'usb' && current.port === port) lost(current);
  };
  serial?.addEventListener('connect', plugged);
  serial?.addEventListener('disconnect', unplugged);

  async function disconnect() {
    stopped = true;
    autoUSB = false;
    ++searchId;
    const closing = retire();
    report('idle', '', 'Đã ngắt kết nối thiết bị.');
    await closing;
  }

  async function destroy() {
    destroyed = true;
    serial?.removeEventListener('connect', plugged);
    serial?.removeEventListener('disconnect', unplugged);
    await disconnect();
  }

  return { connectUSB, connectBLE, autoConnect, disconnect, destroy };
}
