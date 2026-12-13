import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { faceLevel, needsRefill, planRefill, type ReserveRow } from '@/lib/bins-replenish';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { StockTaskService } from './tasks';

export interface FaceView {
  assignmentId: string;
  locationId: string;
  locationCode: string;
  productId: string;
  productName: string;
  sku: string;
  binId: string;
  binCode: string;
  onHand: number;
  heldForPicks: number;
  inbound: number;
  min: number;
  max: number;
  /** What the face has to sell: on hand less held for picks, plus what is on its way. */
  level: number;
  due: boolean;
}

export interface ScanResult {
  faces: number;
  due: number;
  lists: { id: string; number: string; tasks: number; locationCode: string }[];
  /** Faces that are due but whose reserve could not cover what they need. */
  short: { productId: string; binCode: string; quantity: number }[];
}

/**
 * Keeps pick faces stocked. A face is due when its level falls below its minimum; the refill brings it to its maximum from the
 * reserve, soonest expiry first. Run by a job, after each pick, and on demand from the Pick faces screen. Design: §11.6.
 */
export class ReplenishmentService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly tasks: StockTaskService,
  ) {}

  /** Every pick face with its refill levels and where it stands. */
  async faces(companyId: string, filter: { locationId?: string; productId?: string; dueOnly?: boolean } = {}): Promise<FaceView[]> {
    const rows = [
      ...(await this.db.execute<{ id: string; location_id: string; code: string; product_id: string; name: string; sku: string; bin_id: string; bin_code: string; on_hand: string; allocated: string; inbound: string; min: string; max: string }>(sql`
        SELECT a.id, a.location_id, loc.code, a.product_id, p.name, p.sku, a.bin_id, b.full_code AS bin_code,
               coalesce(sum(bb.on_hand), 0)::text AS on_hand, coalesce(sum(bb.allocated), 0)::text AS allocated,
               coalesce((SELECT sum(t.quantity - t.quantity_done) FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id
                          WHERE l.kind = 'replenish' AND t.state = 'open' AND t.to_bin_id = a.bin_id AND t.product_id = a.product_id), 0)::text AS inbound,
               a.min_quantity::text AS min, a.max_quantity::text AS max
          FROM stock_bin_assignments a
          JOIN stock_locations loc ON loc.id = a.location_id AND loc.bin_mode <> 'off'
          JOIN products p ON p.id = a.product_id
          JOIN stock_bins b ON b.id = a.bin_id AND b.is_active
          LEFT JOIN stock_bin_balances bb ON bb.bin_id = a.bin_id AND bb.product_id = a.product_id
         WHERE a.company_id = ${companyId}::uuid AND a.role = 'pick_face' AND a.min_quantity IS NOT NULL AND a.max_quantity IS NOT NULL
           ${filter.locationId === undefined ? sql`` : sql`AND a.location_id = ${filter.locationId}::uuid`}
           ${filter.productId === undefined ? sql`` : sql`AND a.product_id = ${filter.productId}`}
         GROUP BY a.id, loc.code, p.name, p.sku, b.full_code
         ORDER BY loc.code, b.full_code LIMIT 5000`)),
    ];
    const views = rows.map((r): FaceView => {
      const f = { onHand: Number(r.on_hand), allocated: Number(r.allocated), inbound: Number(r.inbound), min: Number(r.min), max: Number(r.max) };
      return { assignmentId: r.id, locationId: r.location_id, locationCode: r.code, productId: r.product_id, productName: r.name, sku: r.sku, binId: r.bin_id, binCode: r.bin_code, onHand: f.onHand, heldForPicks: f.allocated, inbound: f.inbound, min: f.min, max: f.max, level: faceLevel(f), due: needsRefill(f) };
    });
    return filter.dueOnly === true ? views.filter((v) => v.due) : views;
  }

  /** The reserve a face can be filled from: the same product in other bins of the location that hold stock for sale. */
  private async reserveFor(companyId: string, locationId: string, productId: string, faceBinId: string): Promise<ReserveRow[]> {
    const rows = [
      ...(await this.db.execute<{ bin_id: string; lot_id: string | null; on_hand: string; allocated: string; unavailable: boolean; expires_on: string | null; seq: number | null; code: string }>(sql`
        SELECT bb.bin_id, bb.lot_id::text AS lot_id, bb.on_hand::text, bb.allocated::text, bb.unavailable, bb.expires_on::text AS expires_on, b.pick_sequence AS seq, b.full_code AS code
          FROM stock_bin_balances bb JOIN stock_bins b ON b.id = bb.bin_id JOIN stock_bin_types bt ON bt.id = b.bin_type_id
         WHERE bb.company_id = ${companyId}::uuid AND bb.location_id = ${locationId}::uuid AND bb.product_id = ${productId} AND bb.bin_id <> ${faceBinId}::uuid
           AND bb.on_hand > bb.allocated AND bt.role IN ('storage','bulk','floor_stack') AND NOT b.block_outbound
         ORDER BY b.full_code LIMIT 200`)),
    ];
    return rows.map((r) => ({ binId: r.bin_id, lotId: r.lot_id, onHand: Number(r.on_hand), allocated: Number(r.allocated), unavailable: r.unavailable, expiresOn: r.expires_on, pickSequence: r.seq, binCode: r.code }));
  }

  /**
   * Looks at the faces (all, one place, or one product), and makes one refill list for each place with faces that are due. A face
   * whose refill is already on its way is left alone, so running it twice makes no second list.
   */
  async scan(companyId: string, actor: string, filter: { locationId?: string; productId?: string } = {}): Promise<ScanResult> {
    const faces = await this.faces(companyId, filter);
    const due = faces.filter((f) => f.due);
    const today = businessDate();
    const byPlace = new Map<string, { code: string; moves: { productId: string; lotId: string | null; fromBinId: string; toBinId: string; quantity: number; trace: string }[] }>();
    const short: ScanResult['short'] = [];
    for (const f of due) {
      const reserve = await this.reserveFor(companyId, f.locationId, f.productId, f.binId);
      const plan = planRefill({ face: { onHand: f.onHand, allocated: f.heldForPicks, inbound: f.inbound, min: f.min, max: f.max }, reserve, today });
      for (const m of plan.moves) {
        const entry = byPlace.get(f.locationId) ?? { code: f.locationCode, moves: [] };
        entry.moves.push({ productId: f.productId, lotId: m.lotId, fromBinId: m.binId, toBinId: f.binId, quantity: m.quantity, trace: `Refill ${f.binCode}: ${m.why}` });
        byPlace.set(f.locationId, entry);
      }
      if (plan.short > 0) short.push({ productId: f.productId, binCode: f.binCode, quantity: plan.short });
    }
    const lists: ScanResult['lists'] = [];
    for (const [locationId, entry] of byPlace) {
      const made = await this.tasks.createMoveList(companyId, locationId, actor, entry.moves, 'Refill the pick faces', 'replenish');
      lists.push({ ...made, locationCode: entry.code });
    }
    return { faces: faces.length, due: due.length, lists, short };
  }
}
