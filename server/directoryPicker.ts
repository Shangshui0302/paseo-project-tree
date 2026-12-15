import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execCommand } from "@getpaseo/plugin/server";

export interface DirectoryPickerOptions {
  initialPath?: string;
  title?: string;
}

export interface DirectoryPickerResult {
  path: string | null;
  cancelled: boolean;
}

const PICKER_TIMEOUT_MS = 55_000;
const DBUS_CONNECT_TIMEOUT_MS = 5_000;

export class PortalUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortalUnavailableError";
  }
}

export interface DbusVariant {
  signature: string;
  value: unknown;
}

export interface DbusMessage {
  endian: "l" | "B";
  type: number;
  flags: number;
  serial: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  destination?: string;
  sender?: string;
  signature: string;
  body: unknown[];
}

export interface DbusEncodeOptions {
  type?: number;
  flags?: number;
  serial: number;
  path?: string;
  interface?: string;
  member?: string;
  errorName?: string;
  replySerial?: number;
  destination?: string;
  signature?: string;
  args?: unknown[];
}

const DBUS_TYPE_METHOD_CALL = 1;
const DBUS_TYPE_METHOD_RETURN = 2;
const DBUS_TYPE_ERROR = 3;
const DBUS_TYPE_SIGNAL = 4;

const HEADER_FIELD_PATH = 1;
const HEADER_FIELD_INTERFACE = 2;
const HEADER_FIELD_MEMBER = 3;
const HEADER_FIELD_ERROR_NAME = 4;
const HEADER_FIELD_REPLY_SERIAL = 5;
const HEADER_FIELD_DESTINATION = 6;
const HEADER_FIELD_SENDER = 7;
const HEADER_FIELD_SIGNATURE = 8;

function alignUp(value: number, alignment: number): number {
  if (alignment <= 1) return value;
  const rem = value % alignment;
  return rem === 0 ? value : value + (alignment - rem);
}

/**
 * Extracts one complete D-Bus type starting at `index`, returning `[typeSig, nextIndex]`.
 */
function parseSingleCompleteType(signature: string, index: number): [string, number] {
  const ch = signature[index];
  if (!ch) {
    throw new Error(`Unexpected end of D-Bus signature at ${index}: "${signature}"`);
  }
  if (ch === "a") {
    const [elemSig, nextIdx] = parseSingleCompleteType(signature, index + 1);
    return [`a${elemSig}`, nextIdx];
  }
  if (ch === "(" || ch === "{") {
    const closeCh = ch === "(" ? ")" : "}";
    let cursor = index + 1;
    let depth = 1;
    while (cursor < signature.length && depth > 0) {
      if (signature[cursor] === ch) depth += 1;
      else if (signature[cursor] === closeCh) depth -= 1;
      cursor += 1;
    }
    if (depth !== 0) {
      throw new Error(`Unclosed D-Bus container type in signature: "${signature}"`);
    }
    return [signature.slice(index, cursor), cursor];
  }
  return [ch, index + 1];
}

function splitCompleteTypes(signature: string): string[] {
  const types: string[] = [];
  let idx = 0;
  while (idx < signature.length) {
    const [single, nextIdx] = parseSingleCompleteType(signature, idx);
    types.push(single);
    idx = nextIdx;
  }
  return types;
}

function getAlignmentOfType(completeType: string): number {
  const ch = completeType[0];
  switch (ch) {
    case "y":
    case "g":
    case "v":
      return 1;
    case "n":
    case "q":
      return 2;
    case "b":
    case "i":
    case "u":
    case "h":
    case "s":
    case "o":
    case "a":
      return 4;
    case "x":
    case "t":
    case "d":
    case "(":
    case "{":
      return 8;
    default:
      throw new Error(`Unsupported D-Bus type "${completeType}"`);
  }
}

class DbusWriter {
  private chunks: Buffer[] = [];
  public offset = 0;

  align(alignment: number): void {
    const target = alignUp(this.offset, alignment);
    if (target > this.offset) {
      this.chunks.push(Buffer.alloc(target - this.offset));
      this.offset = target;
    }
  }

  writeBytes(buf: Buffer): void {
    if (buf.length === 0) return;
    this.chunks.push(buf);
    this.offset += buf.length;
  }

  writeByte(value: number): void {
    const b = Buffer.allocUnsafe(1);
    b.writeUInt8(value & 0xff, 0);
    this.writeBytes(b);
  }

  writeUInt16LE(value: number): void {
    this.align(2);
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(value, 0);
    this.writeBytes(b);
  }

  writeInt16LE(value: number): void {
    this.align(2);
    const b = Buffer.allocUnsafe(2);
    b.writeInt16LE(value, 0);
    this.writeBytes(b);
  }

  writeUInt32LE(value: number): void {
    this.align(4);
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(value >>> 0, 0);
    this.writeBytes(b);
  }

  writeInt32LE(value: number): void {
    this.align(4);
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(value | 0, 0);
    this.writeBytes(b);
  }

  writeUInt64LE(value: bigint | number): void {
    this.align(8);
    const b = Buffer.allocUnsafe(8);
    b.writeBigUInt64LE(BigInt(value), 0);
    this.writeBytes(b);
  }

  writeInt64LE(value: bigint | number): void {
    this.align(8);
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(value), 0);
    this.writeBytes(b);
  }

  writeDoubleLE(value: number): void {
    this.align(8);
    const b = Buffer.allocUnsafe(8);
    b.writeDoubleLE(value, 0);
    this.writeBytes(b);
  }

  writeString(value: string): void {
    const utf8 = Buffer.from(value, "utf8");
    this.writeUInt32LE(utf8.length);
    this.writeBytes(utf8);
    this.writeByte(0);
  }

  writeSignature(sig: string): void {
    const ascii = Buffer.from(sig, "ascii");
    this.writeByte(ascii.length);
    this.writeBytes(ascii);
    this.writeByte(0);
  }

  writeValue(completeType: string, value: unknown): void {
    const first = completeType[0];
    switch (first) {
      case "y":
        this.writeByte(Number(value));
        return;
      case "b":
        this.writeUInt32LE(value ? 1 : 0);
        return;
      case "n":
        this.writeInt16LE(Number(value));
        return;
      case "q":
        this.writeUInt16LE(Number(value));
        return;
      case "i":
        this.writeInt32LE(Number(value));
        return;
      case "u":
      case "h":
        this.writeUInt32LE(Number(value));
        return;
      case "x":
        this.writeInt64LE(value as bigint | number);
        return;
      case "t":
        this.writeUInt64LE(value as bigint | number);
        return;
      case "d":
        this.writeDoubleLE(Number(value));
        return;
      case "s":
      case "o":
        this.writeString(String(value));
        return;
      case "g":
        this.writeSignature(String(value));
        return;
      case "v": {
        const variant = value as DbusVariant;
        this.writeSignature(variant.signature);
        const innerTypes = splitCompleteTypes(variant.signature);
        if (innerTypes.length !== 1) {
          throw new Error(`D-Bus variant must have exactly 1 type: "${variant.signature}"`);
        }
        this.writeValue(innerTypes[0], variant.value);
        return;
      }
      case "a": {
        const elemType = completeType.slice(1);
        const elemAlign = getAlignmentOfType(elemType);
        if (elemType === "y" && Buffer.isBuffer(value)) {
          this.writeUInt32LE(value.length);
          this.align(elemAlign);
          this.writeBytes(value);
          return;
        }

        const items =
          elemType.startsWith("{") && !Array.isArray(value) && value && typeof value === "object"
            ? Object.entries(value as Record<string, unknown>)
            : (value as unknown[]);

        this.align(4);
        const lengthPos = this.offset;
        this.writeUInt32LE(0);
        this.align(elemAlign);
        const startPos = this.offset;
        for (const item of items) {
          this.writeValue(elemType, item);
        }
        const endPos = this.offset;
        const bodyLen = endPos - startPos;
        const assembled = this.toBuffer();
        assembled.writeUInt32LE(bodyLen >>> 0, lengthPos);
        this.chunks = [assembled];
        this.offset = assembled.length;
        return;
      }
      case "(": {
        this.align(8);
        const inner = completeType.slice(1, -1);
        const fields = splitCompleteTypes(inner);
        const tuple = value as unknown[];
        for (let i = 0; i < fields.length; i += 1) {
          this.writeValue(fields[i], tuple[i]);
        }
        return;
      }
      case "{": {
        this.align(8);
        const inner = completeType.slice(1, -1);
        const fields = splitCompleteTypes(inner);
        if (fields.length !== 2) {
          throw new Error(`Invalid D-Bus dict entry type: "${completeType}"`);
        }
        const pair = value as [unknown, unknown];
        this.writeValue(fields[0], pair[0]);
        this.writeValue(fields[1], pair[1]);
        return;
      }
      default:
        throw new Error(`Unsupported D-Bus write type "${completeType}"`);
    }
  }

  toBuffer(): Buffer {
    return Buffer.concat(this.chunks, this.offset);
  }
}

class DbusReader {
  public offset = 0;

  constructor(
    private readonly buf: Buffer,
    private readonly endian: "l" | "B",
  ) {}

  align(alignment: number): void {
    this.offset = alignUp(this.offset, alignment);
  }

  readByte(): number {
    const val = this.buf.readUInt8(this.offset);
    this.offset += 1;
    return val;
  }

  readUInt16(): number {
    this.align(2);
    const val =
      this.endian === "l" ? this.buf.readUInt16LE(this.offset) : this.buf.readUInt16BE(this.offset);
    this.offset += 2;
    return val;
  }

  readInt16(): number {
    this.align(2);
    const val =
      this.endian === "l" ? this.buf.readInt16LE(this.offset) : this.buf.readInt16BE(this.offset);
    this.offset += 2;
    return val;
  }

  readUInt32(): number {
    this.align(4);
    const val =
      this.endian === "l" ? this.buf.readUInt32LE(this.offset) : this.buf.readUInt32BE(this.offset);
    this.offset += 4;
    return val;
  }

  readInt32(): number {
    this.align(4);
    const val =
      this.endian === "l" ? this.buf.readInt32LE(this.offset) : this.buf.readInt32BE(this.offset);
    this.offset += 4;
    return val;
  }

  readUInt64(): bigint {
    this.align(8);
    const val =
      this.endian === "l"
        ? this.buf.readBigUInt64LE(this.offset)
        : this.buf.readBigUInt64BE(this.offset);
    this.offset += 8;
    return val;
  }

  readInt64(): bigint {
    this.align(8);
    const val =
      this.endian === "l"
        ? this.buf.readBigInt64LE(this.offset)
        : this.buf.readBigInt64BE(this.offset);
    this.offset += 8;
    return val;
  }

  readDouble(): number {
    this.align(8);
    const val =
      this.endian === "l" ? this.buf.readDoubleLE(this.offset) : this.buf.readDoubleBE(this.offset);
    this.offset += 8;
    return val;
  }

  readString(): string {
    const byteLen = this.readUInt32();
    const str = this.buf.toString("utf8", this.offset, this.offset + byteLen);
    this.offset += byteLen + 1;
    return str;
  }

  readSignature(): string {
    const byteLen = this.readByte();
    const sig = this.buf.toString("ascii", this.offset, this.offset + byteLen);
    this.offset += byteLen + 1;
    return sig;
  }

  readValue(completeType: string): unknown {
    const first = completeType[0];
    switch (first) {
      case "y":
        return this.readByte();
      case "b":
        return this.readUInt32() !== 0;
      case "n":
        return this.readInt16();
      case "q":
        return this.readUInt16();
      case "i":
        return this.readInt32();
      case "u":
      case "h":
        return this.readUInt32();
      case "x":
        return this.readInt64();
      case "t":
        return this.readUInt64();
      case "d":
        return this.readDouble();
      case "s":
      case "o":
        return this.readString();
      case "g":
        return this.readSignature();
      case "v": {
        const sig = this.readSignature();
        const innerTypes = splitCompleteTypes(sig);
        if (innerTypes.length !== 1) {
          throw new Error(`D-Bus variant must contain 1 type: "${sig}"`);
        }
        return this.readValue(innerTypes[0]);
      }
      case "a": {
        const elemType = completeType.slice(1);
        const elemAlign = getAlignmentOfType(elemType);
        const byteLen = this.readUInt32();
        // D-Bus arrays always align to element boundary before data, even when empty.
        this.align(elemAlign);
        const endOffset = this.offset + byteLen;
        if (elemType === "y") {
          const slice = Buffer.from(this.buf.subarray(this.offset, endOffset));
          this.offset = endOffset;
          return slice;
        }
        if (elemType.startsWith("{")) {
          const dict: Record<string, unknown> = {};
          while (this.offset < endOffset) {
            const [k, v] = this.readValue(elemType) as [unknown, unknown];
            dict[String(k)] = v;
          }
          return dict;
        }
        const items: unknown[] = [];
        while (this.offset < endOffset) {
          items.push(this.readValue(elemType));
        }
        return items;
      }
      case "(": {
        this.align(8);
        const fields = splitCompleteTypes(completeType.slice(1, -1));
        return fields.map((fieldType) => this.readValue(fieldType));
      }
      case "{": {
        this.align(8);
        const fields = splitCompleteTypes(completeType.slice(1, -1));
        if (fields.length !== 2) {
          throw new Error(`Invalid D-Bus dict entry type: "${completeType}"`);
        }
        const key = this.readValue(fields[0]);
        const val = this.readValue(fields[1]);
        return [key, val];
      }
      default:
        throw new Error(`Unsupported D-Bus read type "${completeType}"`);
    }
  }
}

export function encodeDbusMessage(options: DbusEncodeOptions): Buffer {
  const signature = options.signature ?? "";
  const args = options.args ?? [];
  const bodyWriter = new DbusWriter();
  if (signature) {
    const argTypes = splitCompleteTypes(signature);
    if (argTypes.length !== args.length) {
      throw new Error(
        `D-Bus signature "${signature}" expects ${argTypes.length} args, got ${args.length}`,
      );
    }
    for (let i = 0; i < argTypes.length; i += 1) {
      bodyWriter.writeValue(argTypes[i], args[i]);
    }
  }
  const bodyBuf = bodyWriter.toBuffer();

  const headerFields: Array<[number, DbusVariant]> = [];
  if (options.path) {
    headerFields.push([HEADER_FIELD_PATH, { signature: "o", value: options.path }]);
  }
  if (options.interface) {
    headerFields.push([HEADER_FIELD_INTERFACE, { signature: "s", value: options.interface }]);
  }
  if (options.member) {
    headerFields.push([HEADER_FIELD_MEMBER, { signature: "s", value: options.member }]);
  }
  if (options.errorName) {
    headerFields.push([HEADER_FIELD_ERROR_NAME, { signature: "s", value: options.errorName }]);
  }
  if (options.replySerial !== undefined) {
    headerFields.push([HEADER_FIELD_REPLY_SERIAL, { signature: "u", value: options.replySerial }]);
  }
  if (options.destination) {
    headerFields.push([HEADER_FIELD_DESTINATION, { signature: "s", value: options.destination }]);
  }
  if (signature) {
    headerFields.push([HEADER_FIELD_SIGNATURE, { signature: "g", value: signature }]);
  }

  const headerWriter = new DbusWriter();
  headerWriter.writeByte("l".charCodeAt(0));
  headerWriter.writeByte(options.type ?? DBUS_TYPE_METHOD_CALL);
  headerWriter.writeByte(options.flags ?? 0);
  headerWriter.writeByte(1);
  headerWriter.writeUInt32LE(bodyBuf.length);
  headerWriter.writeUInt32LE(options.serial);
  headerWriter.writeValue("a(yv)", headerFields);
  headerWriter.align(8);

  return Buffer.concat([headerWriter.toBuffer(), bodyBuf]);
}

export function extractDbusFrames(buffer: Buffer): { frames: Buffer[]; rest: Buffer } {
  const frames: Buffer[] = [];
  let cursor = 0;
  while (buffer.length - cursor >= 16) {
    const endianByte = buffer[cursor];
    const isLE = endianByte === 0x6c;
    const isBE = endianByte === 0x42;
    if (!isLE && !isBE) {
      throw new Error(`Invalid D-Bus message endian byte: 0x${endianByte.toString(16)}`);
    }
    const bodyLen = isLE ? buffer.readUInt32LE(cursor + 4) : buffer.readUInt32BE(cursor + 4);
    const fieldsLen = isLE ? buffer.readUInt32LE(cursor + 12) : buffer.readUInt32BE(cursor + 12);
    const headerLen = alignUp(16 + fieldsLen, 8);
    const totalLen = headerLen + bodyLen;
    if (buffer.length - cursor < totalLen) {
      break;
    }
    frames.push(buffer.subarray(cursor, cursor + totalLen));
    cursor += totalLen;
  }
  return {
    frames,
    rest: cursor === 0 ? buffer : Buffer.from(buffer.subarray(cursor)),
  };
}

export function decodeDbusMessage(frame: Buffer): DbusMessage {
  const endianByte = frame[0];
  const endian: "l" | "B" = endianByte === 0x42 ? "B" : "l";
  if (endianByte !== 0x6c && endianByte !== 0x42) {
    throw new Error(`Invalid D-Bus endian byte: 0x${endianByte.toString(16)}`);
  }

  const reader = new DbusReader(frame, endian);
  reader.offset = 1;
  const type = reader.readByte();
  const flags = reader.readByte();
  reader.readByte(); // major protocol version
  const bodyLen = reader.readUInt32();
  const serial = reader.readUInt32();
  const fields = reader.readValue("a(yv)") as Array<[number, unknown]>;
  reader.align(8);

  const msg: DbusMessage = {
    endian,
    type,
    flags,
    serial,
    signature: "",
    body: [],
  };

  for (const [code, val] of fields) {
    switch (code) {
      case HEADER_FIELD_PATH:
        msg.path = String(val);
        break;
      case HEADER_FIELD_INTERFACE:
        msg.interface = String(val);
        break;
      case HEADER_FIELD_MEMBER:
        msg.member = String(val);
        break;
      case HEADER_FIELD_ERROR_NAME:
        msg.errorName = String(val);
        break;
      case HEADER_FIELD_REPLY_SERIAL:
        msg.replySerial = Number(val);
        break;
      case HEADER_FIELD_DESTINATION:
        msg.destination = String(val);
        break;
      case HEADER_FIELD_SENDER:
        msg.sender = String(val);
        break;
      case HEADER_FIELD_SIGNATURE:
        msg.signature = String(val);
        break;
    }
  }

  if (bodyLen > 0 && msg.signature) {
    const argTypes = splitCompleteTypes(msg.signature);
    msg.body = argTypes.map((argType) => reader.readValue(argType));
  }

  return msg;
}

function decodeDbusEscapedValue(raw: string): string {
  return raw.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

export function resolveDbusUnixSocketTargets(): net.NetConnectOpts[] {
  const candidates: net.NetConnectOpts[] = [];
  const addressEnv = process.env.DBUS_SESSION_BUS_ADDRESS?.trim();
  if (addressEnv) {
    for (const part of addressEnv.split(";")) {
      const trimmed = part.trim();
      if (!trimmed.startsWith("unix:")) continue;
      const params = trimmed.slice("unix:".length).split(",");
      let socketPath: string | null = null;
      let abstractName: string | null = null;
      for (const kv of params) {
        const eqIdx = kv.indexOf("=");
        if (eqIdx < 0) continue;
        const key = kv.slice(0, eqIdx).trim();
        const val = decodeDbusEscapedValue(kv.slice(eqIdx + 1).trim());
        if (key === "path" && val) socketPath = val;
        if (key === "abstract" && val) abstractName = val;
      }
      if (socketPath) {
        candidates.push({ path: socketPath });
      } else if (abstractName) {
        candidates.push({ path: `\0${abstractName}` });
      }
    }
  }

  const runtimeBus = process.env.XDG_RUNTIME_DIR
    ? path.join(process.env.XDG_RUNTIME_DIR, "bus")
    : null;
  if (runtimeBus) {
    candidates.push({ path: runtimeBus });
  }

  if (typeof process.getuid === "function") {
    candidates.push({ path: `/run/user/${process.getuid()}/bus` });
  }

  const seen = new Set<string>();
  return candidates.filter((opt) => {
    const key = "path" in opt ? String(opt.path) : "";
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export class DbusSessionClient {
  private serialCounter = 1;
  private buffer: Buffer = Buffer.alloc(0);
  private pendingCalls = new Map<
    number,
    { resolve: (msg: DbusMessage) => void; reject: (err: Error) => void }
  >();
  private signalListeners = new Set<(msg: DbusMessage) => void>();
  private closeListeners = new Set<(err: Error) => void>();
  private closed = false;

  private constructor(private readonly socket: net.Socket) {
    socket.on("data", (chunk: Buffer) => {
      this.onData(chunk);
    });
    socket.on("error", (err) => {
      this.failAll(err instanceof Error ? err : new Error(String(err)));
    });
    socket.on("close", () => {
      this.closed = true;
      this.failAll(new PortalUnavailableError("D-Bus session connection closed."));
    });
  }

  static async connect(timeoutMs = DBUS_CONNECT_TIMEOUT_MS): Promise<DbusSessionClient> {
    const targets = resolveDbusUnixSocketTargets();
    if (targets.length === 0) {
      throw new PortalUnavailableError("No session D-Bus socket found.");
    }

    let lastError: unknown;
    for (const target of targets) {
      try {
        return await DbusSessionClient.connectSingle(target, timeoutMs);
      } catch (err) {
        lastError = err;
      }
    }
    throw new PortalUnavailableError(
      lastError instanceof Error ? lastError.message : "Unable to connect to session D-Bus.",
    );
  }

  private static connectSingle(
    connectOpts: net.NetConnectOpts,
    timeoutMs: number,
  ): Promise<DbusSessionClient> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(connectOpts);
      let settled = false;
      let authBuf = Buffer.alloc(0);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(new PortalUnavailableError("D-Bus session connection timed out."));
      }, timeoutMs);

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const onAuthData = (chunk: Buffer) => {
        authBuf = Buffer.concat([authBuf, chunk]);
        const lineEnd = authBuf.indexOf("\r\n");
        if (lineEnd === -1) return;

        const line = authBuf.subarray(0, lineEnd).toString("ascii");
        const remaining = Buffer.from(authBuf.subarray(lineEnd + 2));

        socket.removeListener("data", onAuthData);
        socket.removeListener("error", fail);
        socket.removeListener("close", onCloseBeforeReady);

        if (!line.startsWith("OK ")) {
          fail(new PortalUnavailableError(`D-Bus SASL auth rejected: ${line}`));
          return;
        }

        socket.write("BEGIN\r\n");
        settled = true;
        clearTimeout(timer);

        const client = new DbusSessionClient(socket);
        if (remaining.length > 0) {
          client.onData(remaining);
        }
        resolve(client);
      };

      const onCloseBeforeReady = () => {
        fail(new PortalUnavailableError("D-Bus socket closed during authentication."));
      };

      socket.on("error", fail);
      socket.on("close", onCloseBeforeReady);
      socket.on("data", onAuthData);
      socket.once("connect", () => {
        const uid = typeof process.getuid === "function" ? process.getuid() : 0;
        const hexUid = Buffer.from(String(uid), "ascii").toString("hex");
        socket.write(`\0AUTH EXTERNAL ${hexUid}\r\n`);
      });
    });
  }

  private failAll(err: Error): void {
    for (const pending of this.pendingCalls.values()) {
      pending.reject(err);
    }
    this.pendingCalls.clear();
    for (const listener of this.closeListeners) {
      listener(err);
    }
    this.closeListeners.clear();
  }

  private onData(chunk: Buffer): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    let extracted: { frames: Buffer[]; rest: Buffer };
    try {
      extracted = extractDbusFrames(this.buffer);
    } catch (err) {
      this.failAll(err instanceof Error ? err : new Error(String(err)));
      this.close();
      return;
    }
    this.buffer = extracted.rest;

    for (const frame of extracted.frames) {
      let msg: DbusMessage;
      try {
        msg = decodeDbusMessage(frame);
      } catch {
        continue;
      }

      if (msg.type === DBUS_TYPE_METHOD_RETURN || msg.type === DBUS_TYPE_ERROR) {
        const pending = msg.replySerial !== undefined ? this.pendingCalls.get(msg.replySerial) : undefined;
        if (pending && msg.replySerial !== undefined) {
          this.pendingCalls.delete(msg.replySerial);
          if (msg.type === DBUS_TYPE_ERROR) {
            const detail =
              typeof msg.body[0] === "string" && msg.body[0]
                ? msg.body[0]
                : msg.errorName ?? "D-Bus error";
            pending.reject(new PortalUnavailableError(`${msg.errorName ?? "D-Bus"}: ${detail}`));
          } else {
            pending.resolve(msg);
          }
        }
      } else if (msg.type === DBUS_TYPE_SIGNAL) {
        for (const listener of this.signalListeners) {
          listener(msg);
        }
      }
    }
  }

  call(
    options: Omit<DbusEncodeOptions, "serial" | "type">,
    timeoutMs = 10_000,
  ): Promise<DbusMessage> {
    if (this.closed) {
      return Promise.reject(new PortalUnavailableError("D-Bus session is closed."));
    }
    const serial = this.serialCounter++;
    const encoded = encodeDbusMessage({
      ...options,
      type: DBUS_TYPE_METHOD_CALL,
      serial,
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(serial);
        reject(new PortalUnavailableError(`D-Bus call timed out: ${options.member ?? ""}`));
      }, timeoutMs);

      this.pendingCalls.set(serial, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.socket.write(encoded);
    });
  }

  sendFireAndForget(options: Omit<DbusEncodeOptions, "serial" | "type">): void {
    if (this.closed) return;
    const serial = this.serialCounter++;
    const encoded = encodeDbusMessage({
      ...options,
      type: DBUS_TYPE_METHOD_CALL,
      serial,
    });
    try {
      this.socket.write(encoded);
    } catch {
      // Ignore write failures while tearing down.
    }
  }

  onSignal(listener: (msg: DbusMessage) => void): () => void {
    this.signalListeners.add(listener);
    return () => {
      this.signalListeners.delete(listener);
    };
  }

  onClose(listener: (err: Error) => void): () => void {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.signalListeners.clear();
    this.failAll(new PortalUnavailableError("D-Bus session closed."));
    this.socket.destroy();
  }
}

export function decodePortalResponseArgs(body: unknown[]): DirectoryPickerResult {
  const responseCode = Number(body[0]);
  const results =
    body[1] && typeof body[1] === "object" ? (body[1] as Record<string, unknown>) : {};
  if (responseCode !== 0) {
    return { path: null, cancelled: true };
  }

  const uris = Array.isArray(results.uris) ? results.uris : [];
  for (const rawUri of uris) {
    if (typeof rawUri !== "string" || !rawUri.startsWith("file://")) continue;
    try {
      return { path: path.resolve(fileURLToPath(rawUri)), cancelled: false };
    } catch {
      continue;
    }
  }

  return { path: null, cancelled: true };
}

export async function pickDirectoryWithXdgPortal(
  startDir: string,
  title: string,
): Promise<DirectoryPickerResult> {
  const client = await DbusSessionClient.connect();
  let actualHandle: string | null = null;

  try {
    const helloReply = await client.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "Hello",
    });
    const uniqueName = String(helloReply.body[0] ?? "");
    if (!uniqueName) {
      throw new PortalUnavailableError("D-Bus Hello did not return a unique connection name.");
    }

    await client.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "AddMatch",
      signature: "s",
      args: [
        "type='signal',sender='org.freedesktop.portal.Desktop',interface='org.freedesktop.portal.Request',member='Response'",
      ],
    });

    const token = `paseo_pt_${randomBytes(8).toString("hex")}`;
    const senderSegment = uniqueName.replace(/^:/, "").replace(/\./g, "_");
    const expectedHandle = `/org/freedesktop/portal/desktop/request/${senderSegment}/${token}`;

    const bufferedSignals: DbusMessage[] = [];
    let resolveSignal: ((msg: DbusMessage) => void) | null = null;
    let rejectSignal: ((err: Error) => void) | null = null;

    const removeSignalListener = client.onSignal((msg) => {
      if (
        msg.interface !== "org.freedesktop.portal.Request" ||
        msg.member !== "Response"
      ) {
        return;
      }
      if (msg.path === expectedHandle || (actualHandle && msg.path === actualHandle)) {
        if (resolveSignal) {
          const cb = resolveSignal;
          resolveSignal = null;
          rejectSignal = null;
          cb(msg);
        } else {
          bufferedSignals.push(msg);
        }
      } else if (!actualHandle) {
        bufferedSignals.push(msg);
      }
    });

    const signalPromise = new Promise<DbusMessage>((resolve, reject) => {
      resolveSignal = resolve;
      rejectSignal = reject;
    });
    void signalPromise.catch(() => undefined);

    const removeCloseListener = client.onClose((err) => {
      rejectSignal?.(err);
    });

    const timer = setTimeout(() => {
      client.sendFireAndForget({
        destination: "org.freedesktop.portal.Desktop",
        path: actualHandle ?? expectedHandle,
        interface: "org.freedesktop.portal.Request",
        member: "Close",
      });
      rejectSignal?.(new Error("Directory picker timed out."));
    }, PICKER_TIMEOUT_MS);

    try {
      const currentFolderBytes = Buffer.concat([Buffer.from(startDir, "utf8"), Buffer.from([0])]);
      const openReply = await client.call({
        destination: "org.freedesktop.portal.Desktop",
        path: "/org/freedesktop/portal/desktop",
        interface: "org.freedesktop.portal.FileChooser",
        member: "OpenFile",
        signature: "ssa{sv}",
        args: [
          "",
          title,
          [
            ["handle_token", { signature: "s", value: token }],
            ["directory", { signature: "b", value: true }],
            ["modal", { signature: "b", value: true }],
            ["current_folder", { signature: "ay", value: currentFolderBytes }],
          ],
        ],
      });
      actualHandle = typeof openReply.body[0] === "string" ? openReply.body[0] : expectedHandle;

      const matchedBuffered = bufferedSignals.find(
        (m) => m.path === actualHandle || m.path === expectedHandle,
      );
      const responseMsg = matchedBuffered ?? (await signalPromise);
      return decodePortalResponseArgs(responseMsg.body);
    } finally {
      clearTimeout(timer);
      removeCloseListener();
      removeSignalListener();
    }
  } finally {
    client.close();
  }
}

async function resolveStartDirectory(initialPath?: string): Promise<string> {
  const candidates: string[] = [];
  if (initialPath?.trim()) {
    const trimmed = initialPath.trim();
    const expanded =
      trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")
        ? path.join(os.homedir(), trimmed.slice(1))
        : trimmed;
    candidates.push(path.resolve(expanded));
  }
  candidates.push(os.homedir());

  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isDirectory()) return candidate;
    } catch {
      continue;
    }
  }
  return os.homedir();
}

function getErrorCode(err: unknown): string | number | undefined {
  if (err && typeof err === "object" && "code" in err) {
    return (err as { code?: string | number }).code;
  }
  return undefined;
}

function isKilledError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && "killed" in err && (err as { killed?: boolean }).killed);
}

async function pickDirectoryLinuxCli(
  startDir: string,
  title: string,
): Promise<DirectoryPickerResult> {
  const trailingStartDir = startDir.endsWith("/") ? startDir : `${startDir}/`;
  const tools: Array<{
    command: string;
    args: string[];
    cancelCodes: ReadonlySet<number>;
  }> = [
    {
      command: "kdialog",
      args: ["--getexistingdirectory", startDir, "--title", title],
      cancelCodes: new Set([1]),
    },
    {
      command: "zenity",
      args: ["--file-selection", "--directory", "--title", title, "--filename", trailingStartDir],
      cancelCodes: new Set([1]),
    },
    {
      command: "yad",
      args: ["--file", "--directory", "--title", title, "--filename", trailingStartDir],
      cancelCodes: new Set([1, 252]),
    },
    {
      command: "qarma",
      args: ["--file-selection", "--directory", "--title", title, "--filename", trailingStartDir],
      cancelCodes: new Set([1]),
    },
  ];

  for (const tool of tools) {
    try {
      const { stdout } = await execCommand(tool.command, tool.args, {
        timeout: PICKER_TIMEOUT_MS,
      });
      const selected = stdout.trim();
      if (!selected) return { path: null, cancelled: true };
      return { path: path.resolve(selected), cancelled: false };
    } catch (err) {
      if (isKilledError(err)) {
        throw new Error("Directory picker timed out.");
      }
      const code = getErrorCode(err);
      if (typeof code === "number" && tool.cancelCodes.has(code)) {
        return { path: null, cancelled: true };
      }
      if (code === "ENOENT") {
        continue;
      }
      continue;
    }
  }

  throw new Error(
    "No desktop directory picker is available on this host. Please enter the directory path manually.",
  );
}

async function pickDirectoryMacOs(startDir: string, title: string): Promise<DirectoryPickerResult> {
  try {
    const { stdout } = await execCommand(
      "osascript",
      [
        "-e",
        "on run argv",
        "-e",
        "set promptText to item 1 of argv",
        "-e",
        "set startDir to item 2 of argv",
        "-e",
        "POSIX path of (choose folder with prompt promptText default location (POSIX file startDir))",
        "-e",
        "end run",
        "--",
        title,
        startDir,
      ],
      { timeout: PICKER_TIMEOUT_MS },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { path: null, cancelled: true };
    const normalized = trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
    return { path: path.resolve(normalized), cancelled: false };
  } catch (err) {
    if (isKilledError(err)) {
      throw new Error("Directory picker timed out.");
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("User canceled") || msg.includes("-128")) {
      return { path: null, cancelled: true };
    }
    throw new Error(`Unable to open macOS folder picker: ${msg}`);
  }
}

async function pickDirectoryWindows(startDir: string, title: string): Promise<DirectoryPickerResult> {
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$dialog.Description = $env:PASEO_PICKER_TITLE",
    "try { $dialog.UseDescriptionForTitle = $true } catch {}",
    "$dialog.ShowNewFolderButton = $true",
    "if ($env:PASEO_PICKER_START_DIR) { $dialog.SelectedPath = $env:PASEO_PICKER_START_DIR }",
    "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }",
    "$result = $dialog.ShowDialog($owner)",
    "$owner.Dispose()",
    "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
  ].join("; ");

  try {
    const { stdout } = await execCommand(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", script],
      {
        timeout: PICKER_TIMEOUT_MS,
        env: {
          ...process.env,
          PASEO_PICKER_TITLE: title,
          PASEO_PICKER_START_DIR: startDir,
        },
      },
    );
    const selected = stdout.trim();
    if (!selected) return { path: null, cancelled: true };
    return { path: path.resolve(selected), cancelled: false };
  } catch (err) {
    if (isKilledError(err)) {
      throw new Error("Directory picker timed out.");
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to open Windows folder picker: ${msg}`);
  }
}

/**
 * Opens the host operating system's native directory picker dialog and returns the selected path.
 */
export async function pickDirectoryNative(
  options: DirectoryPickerOptions = {},
): Promise<DirectoryPickerResult> {
  const startDir = await resolveStartDirectory(options.initialPath);
  const title = options.title?.trim() || "Select directory";

  if (process.platform === "linux") {
    try {
      return await pickDirectoryWithXdgPortal(startDir, title);
    } catch (err) {
      if (err instanceof PortalUnavailableError) {
        return pickDirectoryLinuxCli(startDir, title);
      }
      throw err;
    }
  }

  if (process.platform === "darwin") {
    return pickDirectoryMacOs(startDir, title);
  }

  if (process.platform === "win32") {
    return pickDirectoryWindows(startDir, title);
  }

  throw new Error(`Unsupported platform for native directory picker: ${process.platform}`);
}
