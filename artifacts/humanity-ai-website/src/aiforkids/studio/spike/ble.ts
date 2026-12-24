/**
 * Kids AI Studio — Robotics Lab: talking to a LEGO SPIKE hub over Bluetooth.
 *
 * LEGO publishes the hub's Bluetooth protocol (SPIKE firmware 3, the "SPIKE
 * Prime BLE protocol"): one GATT service, a write characteristic the hub
 * reads from and a notify characteristic it writes to. Every message is
 * COBS-encoded, XORed with 3 and ended with 0x02. We use the handful of
 * messages a program upload needs:
 *
 *   InfoRequest/Response          what the hub can take per packet and chunk
 *   ClearSlotRequest/Response     empty the program slot first
 *   StartFileUploadRequest        name, slot and the program's CRC-32
 *   TransferChunkRequest          the program, in chunks, each with a running CRC
 *   ProgramFlowRequest            start or stop the slot
 *   ConsoleNotification           the program's print() output and errors
 *
 * Web Bluetooth only exists in Chrome and Edge (desktop and Android), and
 * needs a click to start. Nothing here runs without the child pressing
 * "Connect"; the hub's own Bluetooth button must be pressed too.
 */

const SERVICE = "0000fd02-0000-1000-8000-00805f9b34fb";
const RX_CHAR = "0000fd02-0001-1000-8000-00805f9b34fb"; // we write here
const TX_CHAR = "0000fd02-0002-1000-8000-00805f9b34fb"; // the hub notifies here

const DELIMITER = 0x02;
const NO_DELIMITER = 0xff;
const COBS_CODE_OFFSET = DELIMITER;
const MAX_BLOCK_SIZE = 84;
const XOR = 3;

/* ---- COBS, LEGO's variant ------------------------------------------------ */

function cobsEncode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let codeIndex = 0;
  let block = 0;
  const begin = () => {
    codeIndex = out.length;
    out.push(NO_DELIMITER);
    block = 1;
  };
  begin();
  for (const byte of data) {
    if (byte > DELIMITER) {
      out.push(byte);
      block++;
    }
    if (byte <= DELIMITER || block > MAX_BLOCK_SIZE) {
      if (byte <= DELIMITER) out[codeIndex] = byte * MAX_BLOCK_SIZE + block + COBS_CODE_OFFSET;
      begin();
    }
  }
  out[codeIndex] = block + COBS_CODE_OFFSET;
  return Uint8Array.from(out);
}

function cobsDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  const unescape = (code: number): [number | null, number] => {
    if (code === NO_DELIMITER) return [null, MAX_BLOCK_SIZE + 1];
    let value = Math.floor((code - COBS_CODE_OFFSET) / MAX_BLOCK_SIZE);
    let block = (code - COBS_CODE_OFFSET) % MAX_BLOCK_SIZE;
    if (block === 0) {
      block = MAX_BLOCK_SIZE;
      value -= 1;
    }
    return [value, block];
  };
  let [value, block] = unescape(data[0]);
  for (let i = 1; i < data.length; i++) {
    block--;
    if (block > 0) {
      out.push(data[i]);
      continue;
    }
    if (value !== null) out.push(value);
    [value, block] = unescape(data[i]);
  }
  return Uint8Array.from(out);
}

function pack(message: Uint8Array): Uint8Array {
  const enc = cobsEncode(message);
  const out = new Uint8Array(enc.length + 1);
  for (let i = 0; i < enc.length; i++) out[i] = enc[i] ^ XOR;
  out[enc.length] = DELIMITER;
  return out;
}

function unpack(frame: Uint8Array): Uint8Array {
  const start = frame[0] === 0x01 ? 1 : 0;
  const body = frame.subarray(start, frame.length - 1).map((b) => b ^ XOR);
  return cobsDecode(body);
}

/* ---- CRC-32 (zlib) ---------------------------------------------------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* ---- Messages ---------------------------------------------------------------- */

const MSG = { info: 0x00, infoResponse: 0x01, startUpload: 0x0c, startUploadResponse: 0x0d, chunk: 0x10, chunkResponse: 0x11, programFlow: 0x1e, programFlowResponse: 0x1f, programFlowNotification: 0x20, console: 0x21, deviceNotificationRequest: 0x28, deviceNotification: 0x3c, clearSlot: 0x46, clearSlotResponse: 0x47 } as const;

export type HubInfo = { firmware: string; rpc: string; maxPacket: number; maxMessage: number; maxChunk: number; product: number };

export type HubStatus = "off" | "connecting" | "ready" | "uploading" | "running" | "error";

/** One thing plugged into a port, as the hub reports it a few times a second. */
export type PortDevice =
  | { kind: "motor"; angle: number; speed: number; position: number }
  | { kind: "force"; value: number; pressed: boolean }
  | { kind: "color"; color: string; reflection: number; rgb: [number, number, number] }
  | { kind: "distance"; cm: number | null }
  | { kind: "matrix" };

export type HubLive = {
  at: number;
  battery: number | null;
  ports: Partial<Record<"A" | "B" | "C" | "D" | "E" | "F", PortDevice>>;
  tilt: { yaw: number; pitch: number; roll: number } | null;
  /** 5x5 light matrix brightness 0-100, row by row (Prime). */
  matrix: number[] | null;
};

export type HubEvents = {
  status: (s: HubStatus, detail?: string) => void;
  console: (line: string) => void;
  live: (live: HubLive) => void;
};

/** Whether this browser can do Web Bluetooth at all. */
export function bluetoothAvailable(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator && window.isSecureContext;
}

export class SpikeHub {
  private device: BluetoothDevice | null = null;
  private rx: BluetoothRemoteGATTCharacteristic | null = null;
  private tx: BluetoothRemoteGATTCharacteristic | null = null;
  private buffer: number[] = [];
  private waiters = new Map<number, { resolve: (m: Uint8Array) => void; reject: (e: Error) => void; timer: number }>();
  info: HubInfo | null = null;
  status: HubStatus = "off";
  name = "";
  private listeners: Partial<HubEvents> = {};

  on<K extends keyof HubEvents>(event: K, fn: HubEvents[K]) {
    this.listeners[event] = fn;
  }

  private setStatus(s: HubStatus, detail?: string) {
    this.status = s;
    this.listeners.status?.(s, detail);
  }

  /** Opens Chrome's device picker (must be called from a click), then connects. */
  async connect(): Promise<HubInfo> {
    if (!bluetoothAvailable()) throw new Error("This browser can't do Bluetooth. Use Chrome or Edge on a laptop or Android tablet.");
    this.setStatus("connecting");
    try {
      this.device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }], optionalServices: [SERVICE] });
      this.name = this.device.name ?? "SPIKE hub";
      this.device.addEventListener("gattserverdisconnected", () => {
        this.rx = this.tx = null;
        this.info = null;
        this.setStatus("off", "The hub disconnected.");
      });
      const server = await this.device.gatt!.connect();
      const service = await server.getPrimaryService(SERVICE);
      this.rx = await service.getCharacteristic(RX_CHAR);
      this.tx = await service.getCharacteristic(TX_CHAR);
      this.tx.addEventListener("characteristicvaluechanged", this.onNotify);
      await this.tx.startNotifications();
      const info = await this.request(MSG.info, new Uint8Array(0), MSG.infoResponse, 4000);
      const dv = new DataView(info.buffer, info.byteOffset, info.byteLength);
      this.info = {
        rpc: `${dv.getUint8(1)}.${dv.getUint8(2)}.${dv.getUint16(3, true)}`,
        firmware: `${dv.getUint8(5)}.${dv.getUint8(6)}.${dv.getUint16(7, true)}`,
        maxPacket: dv.getUint16(9, true),
        maxMessage: dv.getUint16(11, true),
        maxChunk: dv.getUint16(13, true),
        product: dv.getUint16(15, true),
      };
      this.setStatus("ready");
      // Ask the hub to report its ports, sensors and battery a few times a second.
      await this.request(MSG.deviceNotificationRequest, u16(250), 0x29, 3000).catch(() => undefined);
      return this.info;
    } catch (err) {
      this.setStatus("error", friendly(err));
      throw err;
    }
  }

  /** The last live report, if the hub has sent one. */
  live: HubLive | null = null;

  get connected(): boolean {
    return Boolean(this.device?.gatt?.connected && this.rx && this.tx);
  }

  disconnect() {
    try {
      this.device?.gatt?.disconnect();
    } catch {
      /* already gone */
    }
    this.rx = this.tx = null;
    this.info = null;
    this.setStatus("off");
  }

  /** Uploads a MicroPython program to a slot and starts it. */
  async run(python: string, slot = 0): Promise<void> {
    if (!this.connected || !this.info) throw new Error("Connect the hub first.");
    this.setStatus("uploading");
    try {
      const program = new TextEncoder().encode(python);
      await this.request(MSG.clearSlot, Uint8Array.of(slot), MSG.clearSlotResponse, 3000).catch(() => undefined);
      const name = new TextEncoder().encode("program.py");
      const start = new Uint8Array(name.length + 1 + 1 + 4);
      start.set(name, 0);
      start[name.length] = 0;
      start[name.length + 1] = slot;
      new DataView(start.buffer).setUint32(name.length + 2, crc32(program), true);
      const ok = await this.request(MSG.startUpload, start, MSG.startUploadResponse, 5000);
      if (ok[1] !== 0x00) throw new Error("The hub didn't accept the program. Is it on firmware 3?");
      let running = 0;
      const chunkSize = Math.max(16, this.info.maxChunk);
      for (let off = 0; off < program.length; off += chunkSize) {
        const chunk = program.subarray(off, Math.min(program.length, off + chunkSize));
        running = crc32(chunk, running);
        const msg = new Uint8Array(4 + 2 + chunk.length);
        const dv = new DataView(msg.buffer);
        dv.setUint32(0, running, true);
        dv.setUint16(4, chunk.length, true);
        msg.set(chunk, 6);
        const res = await this.request(MSG.chunk, msg, MSG.chunkResponse, 5000);
        if (res[1] !== 0x00) throw new Error("A piece of the program didn't arrive. Try again.");
      }
      const flow = await this.request(MSG.programFlow, Uint8Array.of(0, slot), MSG.programFlowResponse, 5000);
      if (flow[1] !== 0x00) throw new Error("The hub couldn't start the program.");
      this.setStatus("running");
    } catch (err) {
      this.setStatus(this.connected ? "ready" : "off", friendly(err));
      throw err;
    }
  }

  async stop(slot = 0): Promise<void> {
    if (!this.connected) return;
    await this.request(MSG.programFlow, Uint8Array.of(1, slot), MSG.programFlowResponse, 3000).catch(() => undefined);
    this.setStatus("ready");
  }

  /* ---- Transport ----------------------------------------------------------- */

  private async send(id: number, payload: Uint8Array): Promise<void> {
    if (!this.rx) throw new Error("Not connected.");
    const msg = new Uint8Array(payload.length + 1);
    msg[0] = id;
    msg.set(payload, 1);
    const packet = pack(msg);
    const size = this.info?.maxPacket ?? 20;
    for (let off = 0; off < packet.length; off += size) {
      // A fresh copy: a subarray's buffer is the whole packet, and the characteristic wants exactly this piece.
      const piece = new Uint8Array(packet.slice(off, Math.min(packet.length, off + size))).buffer as ArrayBuffer;
      if (this.rx.properties.writeWithoutResponse) await this.rx.writeValueWithoutResponse(piece);
      else await this.rx.writeValueWithResponse(piece);
    }
  }

  private request(id: number, payload: Uint8Array, responseId: number, timeoutMs: number): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.waiters.delete(responseId);
        reject(new Error("The hub didn't answer. Is it awake and close by?"));
      }, timeoutMs);
      this.waiters.set(responseId, { resolve, reject, timer });
      this.send(id, payload).catch((err) => {
        window.clearTimeout(timer);
        this.waiters.delete(responseId);
        reject(err);
      });
    });
  }

  private onNotify = (e: Event) => {
    const value = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (!value) return;
    for (let i = 0; i < value.byteLength; i++) {
      const b = value.getUint8(i);
      this.buffer.push(b);
      if (b === DELIMITER) {
        const frame = Uint8Array.from(this.buffer);
        this.buffer = [];
        try {
          this.handle(unpack(frame));
        } catch (err) {
          console.warn("[spike] bad frame", err);
        }
      }
    }
  };

  private handle(msg: Uint8Array) {
    const id = msg[0];
    const waiter = this.waiters.get(id);
    if (waiter) {
      window.clearTimeout(waiter.timer);
      this.waiters.delete(id);
      waiter.resolve(msg);
      return;
    }
    if (id === MSG.console) {
      const text = new TextDecoder().decode(msg.subarray(1)).replace(/\0+$/, "");
      if (text.trim()) this.listeners.console?.(text);
    } else if (id === MSG.programFlowNotification) {
      if (msg[1] === 1 && this.status === "running") this.setStatus("ready", "The program finished.");
    } else if (id === MSG.deviceNotification) {
      const live = parseDeviceNotification(msg);
      if (live) {
        this.live = live;
        this.listeners.live?.(live);
      }
    }
  }
}

function u16(n: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, n, true);
  return out;
}

const PORT_NAMES = ["A", "B", "C", "D", "E", "F"] as const;
const COLOR_NAMES: Record<number, string> = { 0: "black", 1: "magenta", 2: "purple", 3: "blue", 4: "azure", 5: "turquoise", 6: "green", 7: "yellow", 8: "orange", 9: "red", 10: "white" };

/**
 * DeviceNotification (0x3C): a u16 size, then one record per device, each
 * starting with a type byte. Field layouts follow LEGO's published message
 * table; anything we do not recognise ends the parse rather than guessing.
 */
export function parseDeviceNotification(msg: Uint8Array): HubLive | null {
  if (msg.length < 3) return null;
  const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
  const live: HubLive = { at: Date.now(), battery: null, ports: {}, tilt: null, matrix: null };
  let i = 3;
  const port = (p: number) => PORT_NAMES[p];
  while (i < msg.length) {
    const type = msg[i];
    switch (type) {
      case 0x00: // battery: level u8
        if (i + 2 > msg.length) return live;
        live.battery = msg[i + 1];
        i += 2;
        break;
      case 0x01: // IMU: up face u8, yaw face u8, yaw/pitch/roll i16, accel xyz i16, gyro xyz i16
        if (i + 21 > msg.length) return live;
        live.tilt = { yaw: dv.getInt16(i + 3, true), pitch: dv.getInt16(i + 5, true), roll: dv.getInt16(i + 7, true) };
        i += 21;
        break;
      case 0x02: // 5x5 matrix: 25 bytes
        if (i + 26 > msg.length) return live;
        live.matrix = Array.from(msg.subarray(i + 1, i + 26));
        i += 26;
        break;
      case 0x0a: {
        // motor: port u8, device type u8, absolute position i16, power i16, speed i8, position i32
        if (i + 12 > msg.length) return live;
        const p = port(msg[i + 1]);
        if (p) live.ports[p] = { kind: "motor", angle: dv.getInt16(i + 3, true), speed: dv.getInt8(i + 7), position: dv.getInt32(i + 8, true) };
        i += 12;
        break;
      }
      case 0x0b: {
        // force sensor: port u8, value u8, pressed u8
        if (i + 4 > msg.length) return live;
        const p = port(msg[i + 1]);
        if (p) live.ports[p] = { kind: "force", value: msg[i + 2], pressed: msg[i + 3] !== 0 };
        i += 4;
        break;
      }
      case 0x0c: {
        // color sensor: port u8, color i8, red u16, green u16, blue u16
        if (i + 9 > msg.length) return live;
        const p = port(msg[i + 1]);
        const c = dv.getInt8(i + 2);
        const rgb: [number, number, number] = [dv.getUint16(i + 3, true), dv.getUint16(i + 5, true), dv.getUint16(i + 7, true)];
        if (p) live.ports[p] = { kind: "color", color: c < 0 ? "none" : COLOR_NAMES[c] ?? "unknown", reflection: Math.round(Math.min(100, (rgb[0] + rgb[1] + rgb[2]) / 30.72)), rgb };
        i += 9;
        break;
      }
      case 0x0d: {
        // distance sensor: port u8, distance i16 (mm, -1 = nothing)
        if (i + 4 > msg.length) return live;
        const p = port(msg[i + 1]);
        const mm = dv.getInt16(i + 2, true);
        if (p) live.ports[p] = { kind: "distance", cm: mm < 0 ? null : Math.round(mm / 10) };
        i += 4;
        break;
      }
      case 0x0e: {
        // 3x3 color matrix: port u8, 9 bytes
        if (i + 11 > msg.length) return live;
        const p = port(msg[i + 1]);
        if (p) live.ports[p] = { kind: "matrix" };
        i += 11;
        break;
      }
      default:
        return live;
    }
  }
  return live;
}

function friendly(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  if (/cancelled|canceled|chooser/i.test(m)) return "No hub picked. Press the Bluetooth button on the hub, then try again.";
  if (/GATT|disconnected|Unknown|network/i.test(m)) return "Lost the hub. Press its Bluetooth button and connect again.";
  return m;
}

export { pack as _pack, unpack as _unpack };
