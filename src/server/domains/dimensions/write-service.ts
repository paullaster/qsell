import type { DimensionRow, DimensionValueRow } from '@/server/db/drizzle/schema';
import { type BranchRepository } from '@/server/domains/branches/repository';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { type DimensionRepository } from './repository';
import { DimensionError } from './errors';
import {
  isDimensionOptionString,
  type DimensionOptionString,
} from './option-strings';

import { emptyToNull, has, trimToNull } from '@/lib/values';

function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '_');
}

export interface DimensionFlagInput {
  isGlobal?: boolean;
  isDefault?: boolean;
  isShortcut?: boolean;
}

/** Apply default → global auto, and global XOR shortcut. */
export function resolveDimensionFlags(input: DimensionFlagInput): {
  isGlobal: boolean;
  isDefault: boolean;
  isShortcut: boolean;
} {
  const isDefault = Boolean(input.isDefault);
  let isGlobal = Boolean(input.isGlobal);
  let isShortcut = Boolean(input.isShortcut);

  if (isDefault) {
    isGlobal = true;
    isShortcut = false;
  }

  if (isGlobal && isShortcut) {
    throw new DimensionError('A dimension cannot be both global and shortcut.');
  }

  if (isDefault && isShortcut) {
    throw new DimensionError('A default dimension cannot be a shortcut.');
  }

  return { isGlobal, isDefault, isShortcut };
}

export class DimensionWriteService {
  constructor(
    private readonly repo: DimensionRepository,
    private readonly branches: BranchRepository,
    private readonly db: DrizzleDb,
  ) {}

  async createDimension(input: {
    companyId: string;
    code: string;
    name: string;
    description?: string | null;
    parentId?: string | null;
    dimensionNo?: number | null;
    isGlobal?: boolean;
    isDefault?: boolean;
    isShortcut?: boolean;
    optionString?: string | null;
    isActive?: boolean;
    blocked?: boolean;
  }): Promise<DimensionRow> {
    const code = normalizeCode(input.code);
    if (!has(code)) throw new DimensionError('Dimension code is required.');
    if (!has(input.name.trim())) throw new DimensionError('Dimension name is required.');

    const existing = await this.repo.getByCode(input.companyId, code);
    if (existing) throw new DimensionError(`Dimension code "${code}" already exists.`);

    const optionString = this.parseOptionString(input.optionString);
    if (optionString !== null) {
      const taken = await this.repo.getByOptionString(input.companyId, optionString);
      if (taken) {
        throw new DimensionError(`Option "${optionString}" is already assigned to another dimension.`);
      }
    }

    await this.assertParentDimension(input.companyId, null, input.parentId ?? null);

    const flags = resolveDimensionFlags({
      isGlobal: input.isGlobal,
      isDefault: input.isDefault,
      isShortcut: input.isShortcut,
    });

    const dimensionNo = await this.resolveDimensionNo(
      input.companyId,
      null,
      input.dimensionNo ?? null,
      flags,
    );

    return await this.repo.insert({
      companyId: input.companyId,
      code,
      name: input.name.trim(),
      description: trimToNull(input.description),
      parentId: emptyToNull(input.parentId),
      dimensionNo,
      ...flags,
      optionString,
      isActive: input.isActive ?? true,
      blocked: input.blocked ?? false,
    });
  }

  async updateDimension(
    id: string,
    patch: {
      code?: string;
      name?: string;
      description?: string | null;
      parentId?: string | null;
      dimensionNo?: number | null;
      isGlobal?: boolean;
      isDefault?: boolean;
      isShortcut?: boolean;
      optionString?: string | null;
      isActive?: boolean;
      blocked?: boolean;
    },
  ): Promise<DimensionRow> {
    const current = await this.repo.getById(id);
    if (!current) throw new DimensionError('Dimension not found.');

    const code =
      patch.code !== undefined ? normalizeCode(patch.code) : current.code;
    if (!has(code)) throw new DimensionError('Dimension code is required.');

    if (code !== current.code) {
      const clash = await this.repo.getByCode(current.companyId, code);
      if (clash && clash.id !== id) {
        throw new DimensionError(`Dimension code "${code}" already exists.`);
      }
    }

    const optionString =
      patch.optionString !== undefined
        ? this.parseOptionString(patch.optionString)
        : current.optionString;
    if (current.isSystem && optionString !== current.optionString) {
      throw new DimensionError(`The ${current.name} dimension is part of the system; it cannot mean anything else.`);
    }
    if (current.isSystem && patch.isActive === false) {
      throw new DimensionError(`The ${current.name} dimension is part of the system; it cannot be switched off.`);
    }

    if (has(optionString)) {
      const taken = await this.repo.getByOptionString(current.companyId, optionString);
      if (taken && taken.id !== id) {
        throw new DimensionError(`Option "${optionString}" is already assigned to another dimension.`);
      }
    }

    const parentId = patch.parentId !== undefined ? patch.parentId : current.parentId;
    await this.assertParentDimension(current.companyId, id, parentId);
    if (await this.repo.wouldCreateDimensionCycle(current.companyId, id, parentId)) {
      throw new DimensionError('Parent would create a cycle.');
    }

    const flags = resolveDimensionFlags({
      isGlobal: patch.isGlobal ?? current.isGlobal,
      isDefault: patch.isDefault ?? current.isDefault,
      isShortcut: patch.isShortcut ?? current.isShortcut,
    });

    const dimensionNo = await this.resolveDimensionNo(
      current.companyId,
      id,
      patch.dimensionNo !== undefined ? patch.dimensionNo : current.dimensionNo,
      flags,
    );

    const updated = await this.repo.update(id, {
      code,
      name: patch.name !== undefined ? patch.name.trim() : current.name,
      description:
        patch.description !== undefined
          ? trimToNull(patch.description)
          : current.description,
      parentId: emptyToNull(parentId),
      dimensionNo,
      ...flags,
      optionString,
      isActive: patch.isActive ?? current.isActive,
      blocked: patch.blocked ?? current.blocked,
    });

    if (!updated) throw new DimensionError('Dimension not found.');

    if (code !== current.code) {
      await this.repo.syncDimensionCodeOnValues(id, code);
    }

    if (optionString === 'branch' && current.optionString !== 'branch') {
      await this.backfillBranchLinks(updated);
    }

    return updated;
  }

  async deleteDimension(id: string): Promise<void> {
    const current = await this.repo.getById(id);
    if (!current) throw new DimensionError('Dimension not found.');
    if (current.isSystem) {
      throw new DimensionError(`The ${current.name} dimension is part of the system and cannot be deleted.`);
    }

    const childDims = await this.repo.countChildDimensions(id);
    if (childDims > 0) {
      throw new DimensionError('Remove or re-parent child dimensions before deleting.');
    }

    const setEntries = await this.repo.countSetEntriesForDimension(id);
    if (setEntries > 0) {
      throw new DimensionError('Cannot delete a dimension that is used on records.');
    }

    const values = await this.repo.listValues(id);
    for (const value of values) {
      await this.deactivateLinkedBranch(value);
    }

    await this.repo.delete(id);
  }

  async createValue(input: {
    dimensionId: string;
    code: string;
    name: string;
    description?: string | null;
    parentId?: string | null;
    isActive?: boolean;
    blocked?: boolean;
  }): Promise<DimensionValueRow> {
    const dimension = await this.repo.getById(input.dimensionId);
    if (!dimension) throw new DimensionError('Dimension not found.');

    const code = normalizeCode(input.code);
    if (!has(code)) throw new DimensionError('Value code is required.');
    if (!has(input.name.trim())) throw new DimensionError('Value name is required.');

    if (dimension.optionString === 'company') {
      throw new DimensionError('The Company dimension holds the company only. Its name and code are changed in Company setup.');
    }

    const values = await this.repo.listValues(dimension.id);
    if (values.some((v) => v.code === code)) {
      throw new DimensionError(`Value code "${code}" already exists on this dimension.`);
    }

    await this.assertParentValue(dimension, null, input.parentId ?? null);

    const isActive = input.isActive ?? true;
    const name = input.name.trim();

    let linkedBranchId: string | null = null;
    if (dimension.optionString === 'branch') {
      linkedBranchId = await this.ensureBranchForValue({
        companyId: dimension.companyId,
        code,
        name,
        isActive,
        linkedBranchId: null,
      });
    }

    return await this.repo.insertValue({
      dimensionId: dimension.id,
      dimensionCode: dimension.code,
      code,
      name,
      description: trimToNull(input.description),
      parentId: emptyToNull(input.parentId),
      linkedBranchId,
      isActive,
      blocked: input.blocked ?? false,
    });
  }

  async updateValue(
    id: string,
    patch: {
      code?: string;
      name?: string;
      description?: string | null;
      parentId?: string | null;
      isActive?: boolean;
      blocked?: boolean;
    },
  ): Promise<DimensionValueRow> {
    const current = await this.repo.getValueById(id);
    if (!current) throw new DimensionError('Dimension value not found.');

    const dimension = await this.repo.getById(current.dimensionId);
    if (!dimension) throw new DimensionError('Dimension not found.');

    if (has(current.linkedCompanyId)) {
      throw new DimensionError('The company value follows Company setup. Change the name or the code there.');
    }
    const code =
      patch.code !== undefined ? normalizeCode(patch.code) : current.code;
    if (!has(code)) throw new DimensionError('Value code is required.');

    if (code !== current.code) {
      const siblings = await this.repo.listValues(dimension.id);
      if (siblings.some((v) => v.code === code && v.id !== id)) {
        throw new DimensionError(`Value code "${code}" already exists on this dimension.`);
      }
    }

    const parentId = patch.parentId !== undefined ? patch.parentId : current.parentId;
    await this.assertParentValue(dimension, id, parentId);
    if (await this.repo.wouldCreateValueCycle(id, parentId)) {
      throw new DimensionError('Parent would create a cycle.');
    }

    const name = patch.name !== undefined ? patch.name.trim() : current.name;
    const isActive =
      patch.isActive ?? current.isActive;

    let linkedBranchId = current.linkedBranchId;
    if (dimension.optionString === 'branch') {
      linkedBranchId = await this.ensureBranchForValue({
        companyId: dimension.companyId,
        code,
        name,
        isActive,
        linkedBranchId: current.linkedBranchId,
      });
    }

    const updated = await this.repo.updateValue(id, {
      code,
      name,
      description:
        patch.description !== undefined
          ? trimToNull(patch.description)
          : current.description,
      parentId: emptyToNull(parentId),
      dimensionCode: dimension.code,
      linkedBranchId,
      isActive,
      blocked: patch.blocked ?? current.blocked,
    });

    if (!updated) throw new DimensionError('Dimension value not found.');
    return updated;
  }

  async deleteValue(id: string): Promise<void> {
    const current = await this.repo.getValueById(id);
    if (!current) throw new DimensionError('Dimension value not found.');

    if (current.isSystem) {
      throw new DimensionError('This value is part of the system and cannot be deleted. The company or branch it stands for is changed where it is kept.');
    }

    const childValues = await this.repo.countChildValues(id);
    if (childValues > 0) {
      throw new DimensionError('Remove or re-parent child values before deleting.');
    }

    const setEntries = await this.repo.countSetEntriesForValue(id);
    if (setEntries > 0) {
      throw new DimensionError('Cannot delete a dimension value that is used on records.');
    }

    await this.deactivateLinkedBranch(current);
    await this.repo.deleteValue(id);
  }

  private async backfillBranchLinks(dimension: DimensionRow): Promise<void> {
    const values = await this.repo.listValues(dimension.id);
    for (const value of values) {
      if (has(value.linkedBranchId)) continue;
      const linkedBranchId = await this.ensureBranchForValue({
        companyId: dimension.companyId,
        code: value.code,
        name: value.name,
        isActive: value.isActive,
        linkedBranchId: null,
      });
      await this.repo.updateValue(value.id, { linkedBranchId });
    }
  }

  private async ensureBranchForValue(input: {
    companyId: string;
    code: string;
    name: string;
    isActive: boolean;
    linkedBranchId: string | null;
  }): Promise<string> {
    if (has(input.linkedBranchId)) {
      const existing = await this.branches.getById(input.linkedBranchId);
      if (existing) {
        const codeClash = await this.branches.getByCode(input.companyId, input.code);
        if (codeClash && codeClash.id !== existing.id) {
          throw new DimensionError(`Branch code "${input.code}" already exists.`);
        }
        await this.branches.update(
          existing.id,
          { code: input.code, name: input.name, isActive: input.isActive },
          { skipValueSync: true },
        );
        return existing.id;
      }
    }

    const byCode = await this.branches.getByCode(input.companyId, input.code);
    if (byCode) {
      await this.branches.update(
        byCode.id,
        { name: input.name, isActive: input.isActive },
        { skipValueSync: true },
      );
      return byCode.id;
    }

    const created = await this.branches.create(
      {
        companyId: input.companyId,
        code: input.code,
        name: input.name,
        isDefault: false,
        isActive: input.isActive,
        actsIndependently: false,
      },
      { skipValueSync: true },
    );

    return created.id;
  }

  private async deactivateLinkedBranch(value: DimensionValueRow): Promise<void> {
    if (!has(value.linkedBranchId)) return;
    const branch = await this.branches.getById(value.linkedBranchId);
    if (!branch) return;
    if (branch.isHq) {
      throw new DimensionError(
        'Cannot delete this value: it is the head office. Make another branch the head office first.',
      );
    }
    if (branch.isDefault) {
      throw new DimensionError(
        'Cannot delete this value: it is linked to the default branch. Change the default branch first.',
      );
    }
    await this.branches.update(branch.id, { isActive: false });
  }

  private async resolveDimensionNo(
    companyId: string,
    selfId: string | null,
    dimensionNo: number | null,
    flags: { isGlobal: boolean; isShortcut: boolean },
  ): Promise<number | null> {
    const prominent = flags.isGlobal || flags.isShortcut;
    if (prominent) {
      if (dimensionNo == null || !Number.isFinite(dimensionNo) || dimensionNo < 1) {
        throw new DimensionError('dimension_no is required for global and shortcut dimensions (integer ≥ 1).');
      }
      const taken = await this.repo.getByDimensionNo(companyId, dimensionNo);
      if (taken && taken.id !== selfId) {
        throw new DimensionError(`dimension_no ${dimensionNo} is already used by ${taken.code}.`);
      }
      return Math.floor(dimensionNo);
    }
    if (dimensionNo != null) {
      const taken = await this.repo.getByDimensionNo(companyId, dimensionNo);
      if (taken && taken.id !== selfId) {
        throw new DimensionError(`dimension_no ${dimensionNo} is already used by ${taken.code}.`);
      }
      return Math.floor(dimensionNo);
    }
    return null;
  }

  private parseOptionString(
    raw: string | null | undefined,
  ): DimensionOptionString | null {
    if (raw == null || raw === '') return null;
    if (!isDimensionOptionString(raw)) {
      throw new DimensionError(`Unknown option string "${raw}".`);
    }
    return raw;
  }

  private async assertParentDimension(
    companyId: string,
    selfId: string | null,
    parentId: string | null,
  ): Promise<void> {
    if (!has(parentId)) return;
    const parent = await this.repo.getById(parentId);
    if (parent?.companyId !== companyId) {
      throw new DimensionError('Parent dimension not found in this company.');
    }
    if (has(selfId) && parentId === selfId) {
      throw new DimensionError('A dimension cannot be its own parent.');
    }
  }

  private async assertParentValue(
    dimension: DimensionRow,
    selfId: string | null,
    parentId: string | null,
  ): Promise<void> {
    if (!has(parentId)) return;
    const parent = await this.repo.getValueById(parentId);
    if (!parent) throw new DimensionError('Parent value not found.');

    if (has(dimension.parentId)) {
      if (parent.dimensionId !== dimension.parentId) {
        throw new DimensionError(
          'Parent value must belong to this dimension’s parent dimension.',
        );
      }
    } else if (parent.dimensionId !== dimension.id) {
      throw new DimensionError(
        'Without a parent dimension, value parents must be on the same dimension.',
      );
    }

    if (has(selfId) && parentId === selfId) {
      throw new DimensionError('A value cannot be its own parent.');
    }
  }
}
