export class FiberRpcError extends Error {
  constructor(
    readonly node: string,
    readonly method: string,
    readonly code: number,
    message: string,
  ) {
    super(`${node}.${method}: ${message}`);
  }
}

export type Hex = `0x${string}`;

export interface InvoiceAttrs {
  description?: string;
  expiry_time?: Hex;
  final_htlc_minimum_expiry_delta?: Hex;
  hash_algorithm?: string;
  payee_public_key?: string;
  udt_script?: unknown;
}

export interface CkbInvoice {
  currency: string;
  amount?: Hex;
  signature?: string;
  data: { timestamp: Hex; payment_hash: Hex; attrs: Record<string, unknown>[] };
}

export interface Tlc {
  id: Hex;
  amount: Hex;
  payment_hash: Hex;
  expiry: Hex;
  status: Record<string, string>;
}

export interface Channel {
  channel_id: Hex;
  is_public: boolean;
  channel_outpoint?: string | null;
  pubkey: string;
  state: { state_name: string; state_flags?: string };
  local_balance: Hex;
  remote_balance: Hex;
  offered_tlc_balance: Hex;
  received_tlc_balance: Hex;
  pending_tlcs: Tlc[];
  enabled: boolean;
  tlc_expiry_delta: Hex;
  tlc_fee_proportional_millionths: Hex;
  created_at: Hex;
  shutdown_transaction_hash?: Hex | null;
}

export type InvoiceStatus = "Open" | "Received" | "Paid" | "Cancelled" | "Expired";
export type PaymentStatus = "Created" | "Inflight" | "Success" | "Failed";

export interface Payment {
  payment_hash: Hex;
  payment_preimage?: Hex | null;
  status: PaymentStatus;
  created_at: Hex;
  last_updated_at: Hex;
  failed_error?: string | null;
  fee: Hex;
}

export interface NewInvoiceParams {
  amount: bigint;
  description: string;
  expirySeconds: number;
  paymentHash?: Hex;
  finalExpiryDeltaMs?: number;
  hashAlgorithm?: "sha256" | "ckb_hash";
}

export const hex = (n: bigint | number): Hex => `0x${BigInt(n).toString(16)}`;
export const big = (h: Hex | string | undefined | null): bigint => (h ? BigInt(h) : 0n);

export function attrs(inv: CkbInvoice): InvoiceAttrs {
  return Object.assign({}, ...inv.data.attrs) as InvoiceAttrs;
}

export class FiberNode {
  private seq = 0;

  constructor(
    readonly role: string,
    readonly url: string,
    readonly currency: "Fibd" | "Fibt",
    private readonly timeoutMs = 20_000,
  ) {}

  async call<T>(method: string, params?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: ++this.seq, method, params: params === undefined ? [] : [params] });
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new FiberRpcError(this.role, method, -1, `unreachable (${(e as Error).message})`);
    }
    const out = (await res.json()) as { result?: T; error?: { code: number; message: string } };
    if (out.error) throw new FiberRpcError(this.role, method, out.error.code, out.error.message);
    return out.result as T;
  }

  nodeInfo() {
    return this.call<{ pubkey: string; version: string; commit_hash: string; addresses: string[] }>("node_info");
  }

  async listChannels(peer?: string, includeClosed = false) {
    const r = await this.call<{ channels: Channel[] }>("list_channels", {
      ...(peer ? { pubkey: peer } : {}),
      include_closed: includeClosed,
    });
    return r.channels;
  }

  newInvoice(p: NewInvoiceParams) {
    return this.call<{ invoice_address: string; invoice: CkbInvoice }>("new_invoice", {
      amount: hex(p.amount),
      currency: this.currency,
      description: p.description,
      expiry: hex(p.expirySeconds),
      hash_algorithm: p.hashAlgorithm ?? "sha256",
      ...(p.paymentHash ? { payment_hash: p.paymentHash } : {}),
      ...(p.finalExpiryDeltaMs ? { final_expiry_delta: hex(p.finalExpiryDeltaMs) } : {}),
    });
  }

  async parseInvoice(address: string) {
    return (await this.call<{ invoice: CkbInvoice }>("parse_invoice", { invoice: address })).invoice;
  }

  getInvoice(paymentHash: Hex) {
    return this.call<{ invoice_address: string; invoice: CkbInvoice; status: InvoiceStatus }>("get_invoice", {
      payment_hash: paymentHash,
    });
  }

  cancelInvoice(paymentHash: Hex) {
    return this.call<unknown>("cancel_invoice", { payment_hash: paymentHash });
  }

  settleInvoice(paymentHash: Hex, preimage: Hex) {
    return this.call<unknown>("settle_invoice", { payment_hash: paymentHash, payment_preimage: preimage });
  }

  sendPayment(p: { invoice?: string; tlcExpiryLimitMs?: number; dryRun?: boolean; targetPubkey?: string; amount?: bigint; keysend?: boolean; maxFeeAmount?: bigint }) {
    return this.call<Payment>("send_payment", {
      ...(p.invoice ? { invoice: p.invoice } : {}),
      ...(p.targetPubkey ? { target_pubkey: p.targetPubkey } : {}),
      ...(p.amount !== undefined ? { amount: hex(p.amount) } : {}),
      ...(p.keysend ? { keysend: true } : {}),
      ...(p.tlcExpiryLimitMs ? { tlc_expiry_limit: hex(Math.max(1, Math.floor(p.tlcExpiryLimitMs))) } : {}),
      ...(p.dryRun ? { dry_run: true } : {}),
      ...(p.maxFeeAmount !== undefined ? { max_fee_amount: hex(p.maxFeeAmount) } : {}),
    });
  }

  getPayment(paymentHash: Hex) {
    return this.call<Payment>("get_payment", { payment_hash: paymentHash });
  }

  updateChannel(channelId: Hex, enabled: boolean) {
    return this.call<null>("update_channel", { channel_id: channelId, enabled });
  }

  async listPeers() {
    return (await this.call<{ peers: { pubkey: string; address: string }[] }>("list_peers")).peers;
  }

  connectPeer(address: string) {
    return this.call<null>("connect_peer", { address });
  }

  disconnectPeer(pubkey: string) {
    return this.call<null>("disconnect_peer", { pubkey });
  }
}

// channel_outpoint is the funding tx hash followed by a 4-byte output index.
export const fundingTx = (c: { channel_outpoint?: string | null }) => (c.channel_outpoint ? (c.channel_outpoint.slice(0, 66) as Hex) : null);

export const isMissing = (e: unknown) => e instanceof FiberRpcError && /not found|not exist/i.test(e.message);
