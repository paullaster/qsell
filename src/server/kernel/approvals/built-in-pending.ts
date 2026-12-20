/**
 * Documents waiting for someone's approval that no workflow holds. Where a company has set up a workflow, the approval engine holds the
 * document and its inbox lists it. Where it has not, the document is approved on its own screen by the built-in two-person rule, and it
 * would be invisible to the people who approve. Every module that has such a document registers a source here, so the Approvals inbox
 * lists those too, with a link to the document.
 */
export interface BuiltInPendingItem {
  kind: string;
  kindLabel: string;
  id: string;
  title: string;
  /** Money, two decimals. */
  amount: string;
  currency: string;
  requestedBy: string | null;
  requestedByName: string | null;
  since: string;
  href: string;
}

export interface BuiltInPendingSource {
  kind: string;
  label: string;
  /** The permission that lets a person approve this kind of document; people without it are not shown its documents. */
  permission: string;
  list(companyId: string): Promise<Omit<BuiltInPendingItem, 'kind' | 'kindLabel'>[]>;
}

export class BuiltInPendingRegistry {
  private readonly sources: BuiltInPendingSource[] = [];

  register(source: BuiltInPendingSource): this {
    if (this.sources.some((s) => s.kind === source.kind)) throw new Error(`A pending-approval source for "${source.kind}" is already registered.`);
    this.sources.push(source);
    return this;
  }

  /** What waits without a workflow, for the kinds the person may approve, oldest first. */
  async list(companyId: string, may: (permission: string) => Promise<boolean>): Promise<BuiltInPendingItem[]> {
    const lists = await Promise.all(
      this.sources.map(async (s) => ((await may(s.permission)) ? (await s.list(companyId)).map((i) => ({ ...i, kind: s.kind, kindLabel: s.label })) : [])),
    );
    return lists.flat().sort((a, b) => a.since.localeCompare(b.since));
  }
}
