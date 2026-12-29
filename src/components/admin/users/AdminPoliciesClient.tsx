'use client';

import { useFeedback } from '@/components/feedback/FeedbackProvider';
import { Tell } from '@/components/feedback/Tell';
import React, { use, useMemo, useState, useTransition } from 'react';
import {
  Fingerprint,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  X,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { type AccessSnapshot } from '@/server/domains/access-control/engine';
import type { PolicyMatch } from '@/server/domains/access-control/repository';
import { ALL_PERMISSION_KEYS } from '@/server/domains/access-control/permissions';
import {
  createPolicyAction,
  deletePolicyAction,
  listPoliciesAction,
  updatePolicyAction,
} from '@/server/domains/access-control/actions';

const fieldClass =
  'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg-strong placeholder:text-fg-faint focus:border-indigo-500 focus:outline-none';

export interface PoliciesSetup {
  policies: PolicyMatch[];
  access: AccessSnapshot;
}

interface PolicyFormState {
  id: string | null;
  key: string;
  name: string;
  description: string;
  permissionKey: string;
  effect: 'allow' | 'deny';
  priority: string;
  isEnabled: boolean;
  conditionText: string;
  conditionError: string | null;
}

function conditionToText(condition: Record<string, unknown>): string {
  if (Object.keys(condition).length === 0) return '{}';
  return JSON.stringify(condition, null, 2);
}

function emptyForm(): PolicyFormState {
  return {
    id: null,
    key: '',
    name: '',
    description: '',
    permissionKey: ALL_PERMISSION_KEYS[0],
    effect: 'allow',
    priority: '100',
    isEnabled: true,
    conditionText: '{}',
    conditionError: null,
  };
}

function formFromPolicy(policy: PolicyMatch): PolicyFormState {
  return {
    id: policy.id,
    key: policy.key,
    name: policy.name,
    description: policy.description,
    permissionKey: policy.permissionKey,
    effect: policy.effect,
    priority: String(policy.priority),
    isEnabled: policy.isEnabled,
    conditionText: conditionToText(policy.condition),
    conditionError: null,
  };
}

function parseCondition(
  text: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: 'Condition must be a JSON object' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
}

export function AdminPoliciesClient({ setupPromise }: { setupPromise: Promise<PoliciesSetup> }) {
  const setup = use(setupPromise);
  const [policies, setPolicies] = useState(setup.policies);
  const [form, setForm] = useState<PolicyFormState>(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const feedback = useFeedback();
  const [pending, startTransition] = useTransition();
  const canManage = useMemo(
    () => setup.access.permissions.includes('policies:manage'),
    [setup.access],
  );

  const refresh = () => {
    startTransition(async () => {
      try {
        setError(null);
        setPolicies(await listPoliciesAction());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load policies');
      }
    });
  };

  const openNew = () => {
    setForm(emptyForm());
    setShowForm(true);
    setError(null);
  };

  const openPolicy = (policy: PolicyMatch) => {
    setForm(formFromPolicy(policy));
    setShowForm(true);
    setError(null);
  };

  const save = () => {
    const parsed = parseCondition(form.conditionText);
    if (!parsed.ok) {
      setForm((f) => ({ ...f, conditionError: parsed.error }));
      return;
    }
    startTransition(async () => {
      try {
        setError(null);
        const priority = Number(form.priority);
        if (!Number.isFinite(priority) || priority < 0) {
          throw new Error('Priority must be a non-negative number');
        }
        if (form.id !== null) {
          await updatePolicyAction(form.id, {
            name: form.name.trim(),
            description: form.description,
            permissionKey: form.permissionKey,
            effect: form.effect,
            priority,
            isEnabled: form.isEnabled,
            condition: parsed.value,
          });
        } else {
          if (form.key.trim() === '') throw new Error('Policy key is required');
          await createPolicyAction({
            key: form.key,
            name: form.name.trim(),
            description: form.description,
            permissionKey: form.permissionKey,
            effect: form.effect,
            priority,
            condition: parsed.value,
          });
        }
        setShowForm(false);
        refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save policy');
      }
    });
  };

  const togglePolicy = (policy: PolicyMatch) => {
    startTransition(async () => {
      try {
        setError(null);
        await updatePolicyAction(policy.id, { isEnabled: !policy.isEnabled });
        refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to toggle policy');
      }
    });
  };

  const removePolicy = async (policy: PolicyMatch) => {
    const sure = await feedback.confirm({ title: `Delete the policy ${policy.name}?`, message: 'Users may lose access that this policy granted.', confirmLabel: 'Delete', danger: true });
    if (!sure) return;
    startTransition(async () => {
      try {
        setError(null);
        await deletePolicyAction(policy.id);
        if (form.id === policy.id) setShowForm(false);
        refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete policy');
      }
    });
  };

  if (!canManage) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2 text-fg-strong">
          <Fingerprint className="h-5 w-5 text-indigo-500" aria-hidden="true" />
          <h2 className="text-xl font-semibold">Access Policies</h2>
        </div>
        <p className="rounded-lg border border-amber-700/40 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          You do not have the <code>policies:manage</code> permission.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-fg-strong">
            <Fingerprint className="h-5 w-5 text-indigo-500" aria-hidden="true" />
            <h2 className="text-xl font-semibold">Access Policies (ABAC)</h2>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">
            Policies evaluate a condition against the user (attributes), the request
            <code className="text-fg"> ctx </code>, and the subject resource. The first enabled
            policy whose condition matches wins. Lower priority numbers run first.
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 sm:w-auto"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New policy
        </button>
      </header>

      {error !== null ? (
        <Tell kind="error" title={error} />
      ) : null}

      {showForm ? (
        <section
          aria-label="Editor"
          className="space-y-4 rounded-xl border border-line bg-surface-sunken/60 p-4 sm:p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-fg-strong">
              {form.id !== null ? 'Edit policy' : 'New policy'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              aria-label="Close editor"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-fg-subtle hover:bg-hover hover:text-fg-strong"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {form.id === null ? (
              <label className="block text-xs text-fg-muted">
                Key (unique, kebab-case)
                <input
                  className={`${fieldClass} mt-1 font-mono`}
                  value={form.key}
                  onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))}
                  placeholder="e.g. no-credit-over-limit"
                />
              </label>
            ) : (
              <label className="block text-xs text-fg-muted">
                Key
                <input className={`${fieldClass} mt-1 font-mono`} value={form.key} disabled />
              </label>
            )}
            <label className="block text-xs text-fg-muted">
              Name
              <input
                className={`${fieldClass} mt-1`}
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </label>
            <label className="block text-xs text-fg-muted">
              Permission dimension
              <select
                className={`${fieldClass} mt-1`}
                value={form.permissionKey}
                onChange={(e) => setForm((f) => ({ ...f, permissionKey: e.target.value }))}
              >
                {ALL_PERMISSION_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-3 min-[420px]:grid-cols-2">
              <label className="block text-xs text-fg-muted">
                Effect
                <select
                  className={`${fieldClass} mt-1`}
                  value={form.effect}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, effect: e.target.value as 'allow' | 'deny' }))
                  }
                >
                  <option value="allow">Allow</option>
                  <option value="deny">Deny</option>
                </select>
              </label>
              <label className="block text-xs text-fg-muted">
                Priority
                <input
                  className={`${fieldClass} mt-1`}
                  type="number"
                  min={0}
                  value={form.priority}
                  onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                />
              </label>
            </div>
            <label className="block text-xs text-fg-muted sm:col-span-2">
              Description
              <input
                className={`${fieldClass} mt-1`}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-fg sm:col-span-2">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={form.isEnabled}
                onChange={(e) => setForm((f) => ({ ...f, isEnabled: e.target.checked }))}
              />
              Enabled
            </label>
          </div>

          <div>
            <label htmlFor="policy-condition" className="mb-1 block text-xs text-fg-muted">
              Condition (JSON). Use <code>user.*</code>, <code>ctx.*</code>, <code>res.*</code>{' '}
              fields with operators{' '}
              <code>eq neq gt gte lt lte in not_in contains matches exists is_null</code> and{' '}
              <code>and or not</code>.{' '}
              <code>
                {'{'}
                {'}'}
              </code>{' '}
              matches everything.
            </label>
            <textarea
              id="policy-condition"
              aria-invalid={form.conditionError !== null}
              aria-describedby={form.conditionError !== null ? 'policy-condition-error' : undefined}
              className={`${fieldClass} mt-1 h-36 font-mono text-xs`}
              value={form.conditionText}
              spellCheck={false}
              onChange={(e) =>
                setForm((f) => ({ ...f, conditionText: e.target.value, conditionError: null }))
              }
            />
            {form.conditionError !== null ? (
              <p id="policy-condition-error" className="mt-1 text-xs text-red-700" role="alert">
                {form.conditionError}
              </p>
            ) : null}
            <p className="mt-1 text-[11px] break-all text-fg-subtle">
              Example:{' '}
              <code>
                {
                  '{"ctx":{"amount":10000},"and":[{"user.role":"admin"},{"ctx.branchId":{"in":["br_1","br_2"]}}]}'
                }
              </code>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <button
              type="button"
              disabled={pending}
              onClick={save}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white hover:bg-indigo-500 disabled:opacity-50 min-h-10"
            >
              {pending ? <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {form.id !== null ? 'Save changes' : 'Create policy'}
            </button>
            {form.id !== null ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  const policy = policies.find((p) => p.id === form.id);
                  if (policy) void removePolicy(policy);
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-red-800 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-10 rounded-lg border border-line-strong px-3 py-2 text-sm text-fg hover:bg-hover"
            >
              Close
            </button>
          </div>
        </section>
      ) : null}

      {policies.length === 0 ? (
        <p className="rounded-xl border border-line px-4 py-6 text-sm text-fg-subtle md:hidden">
          No access policies yet. Roles handle most access; create a policy for context-aware
          rules.
        </p>
      ) : (
        <ul className="space-y-3 md:hidden">
          {policies.map((policy) => (
            <li key={policy.id} className="space-y-2 rounded-xl border border-line bg-surface p-4">
              <div className="min-w-0">
                <p className="font-medium text-fg-strong">{policy.name}</p>
                <p className="font-mono text-xs break-all text-fg-subtle">{policy.key}</p>
              </div>
              <p className="font-mono text-xs break-all text-fg-muted">{policy.permissionKey}</p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] ${
                    policy.effect === 'allow'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-red-50 text-red-800'
                  }`}
                >
                  {policy.effect}
                </span>
                <span>Priority {policy.priority}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => togglePolicy(policy)}
                  aria-pressed={policy.isEnabled}
                  aria-label={`${policy.name}: ${policy.isEnabled ? 'enabled' : 'disabled'}. Toggle`}
                  className={`min-h-10 rounded-lg px-2 text-xs ${
                    policy.isEnabled
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-surface-sunken text-fg-subtle'
                  }`}
                >
                  {policy.isEnabled ? 'Enabled' : 'Disabled'}
                </button>
                <button
                  type="button"
                  onClick={() => openPolicy(policy)}
                  aria-label={`Edit policy ${policy.name}`}
                  className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg border border-line-strong px-2 text-xs text-fg hover:bg-hover"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => void removePolicy(policy)}
                  aria-label={`Delete policy ${policy.name}`}
                  className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg border border-red-700 px-2 text-xs text-red-700 hover:bg-red-50 dark:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="hidden overflow-x-auto rounded-xl border border-line md:block">
        <table className="w-full min-w-[44rem] text-left text-sm text-fg">
          <caption className="sr-only">Access policies</caption>
          <thead className="bg-surface-raised text-xs text-fg-subtle">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Policy</th>
              <th scope="col" className="px-4 py-2 font-medium">Permission</th>
              <th scope="col" className="px-4 py-2 font-medium">Effect</th>
              <th scope="col" className="px-4 py-2 font-medium">Priority</th>
              <th scope="col" className="px-4 py-2 font-medium">Status</th>
              <th scope="col" className="px-4 py-2 text-right">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {policies.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-fg-subtle">
                  No access policies yet. Roles handle most access; create a policy for
                  context-aware rules.
                </td>
              </tr>
            ) : (
              policies.map((policy) => (
                <tr key={policy.id} className="border-t border-line hover:bg-hover">
                  <td className="px-4 py-3">
                    <p className="text-fg-strong">{policy.name}</p>
                    <p className="font-mono text-xs text-fg-subtle">{policy.key}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-fg-muted">{policy.permissionKey}</td>
                  <td className="px-4 py-3">
                    {policy.effect === 'allow' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> allow
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] text-red-700">
                        <XCircle className="h-3 w-3" aria-hidden="true" /> deny
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-fg-muted">{policy.priority}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => togglePolicy(policy)}
                      aria-pressed={policy.isEnabled}
                      aria-label={`${policy.name}: ${policy.isEnabled ? 'enabled' : 'disabled'}. Toggle`}
                      className={`min-h-8 rounded-full px-3 py-1 text-[11px] ${
                        policy.isEnabled
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-surface-sunken text-fg-subtle'
                      }`}
                    >
                      {policy.isEnabled ? 'enabled' : 'disabled'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openPolicy(policy)}
                      aria-label={`Edit policy ${policy.name}`}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs text-indigo-700 hover:bg-hover dark:text-indigo-300"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void removePolicy(policy)}
                      aria-label={`Delete policy ${policy.name}`}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs text-red-700 hover:bg-red-50 dark:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
