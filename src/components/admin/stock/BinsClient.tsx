'use client';

import { use, useState } from 'react';
import { binLocationsAction, type BinLocationView } from '@/server/domains/stock/bin-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  Chip,
  LoadFailed,
  Message,
  type Notice,
  PageHeader,
  buttonClass,
  cardClass,
  primaryClass,
} from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';
import { BinSetupForm } from './BinSetupForm';
import { BinLayoutView } from './BinLayoutView';
import { BinTypesPanel } from './BinTypesPanel';
import { PickFacesPanel } from './PickFacesPanel';
import { HandlingUnitsPanel } from './HandlingUnitsPanel';
import { StockInBinsPanel } from './StockInBinsPanel';
import { BinModeControls } from './BinModeControls';
import { LotsPanel, type LotRights } from './LotsPanel';
import { PutawayRulesPanel } from './PutawayRulesPanel';
import { RemovalRulesPanel } from './RemovalRulesPanel';
import { BinChecksPanel } from './BinChecksPanel';

type FirstResult = Awaited<ReturnType<typeof binLocationsAction>>;

const HANDLING_WORDS: Record<string, string> = {
  column: 'Unsellable stock is marked inside the location',
  locations: 'Unsellable stock has locations of its own',
};
const PICKING_WORDS: Record<string, string> = {
  system: 'The system chooses the bin for a sale',
  manual: 'A person chooses the bin afterwards',
};

export function BinsClient({
  locations,
  canManage,
  canMove,
  canGoLive,
  canLots,
  canRules,
  canTasks,
}: {
  locations: ReturnType<typeof binLocationsAction>;
  canManage: Promise<boolean>;
  canMove: Promise<boolean>;
  canGoLive: Promise<boolean>;
  canLots: Promise<LotRights>;
  canRules: Promise<boolean>;
  canTasks: Promise<boolean>;
}) {
  const first = use(locations);
  const may = use(canManage);
  const move = use(canMove);
  const goLive = use(canGoLive);
  const lots = use(canLots);
  const rules = use(canRules);
  const tasks = use(canTasks);
  return first.ok ? (
    <BinsView
      first={first.data.locations}
      may={may}
      move={move}
      goLive={goLive}
      lots={lots}
      rules={rules}
      tasks={tasks}
    />
  ) : (
    <LoadFailed error={first.error} />
  );
}

function BinsView({
  first,
  may,
  move,
  goLive,
  lots,
  rules,
  tasks,
}: {
  first: BinLocationView[];
  may: boolean;
  move: boolean;
  goLive: boolean;
  lots: LotRights;
  rules: boolean;
  tasks: boolean;
}) {
  const [locations, setLocations] = useState(first);
  const [tab, setTab] = useState<'layout' | 'stock' | 'pallets' | 'faces' | 'rules' | 'removal' | 'lots' | 'types' | 'checks'>(
    'layout',
  );
  const start =
    first.find((l) => l.levels !== null) ?? first.find((l) => l.isActive) ?? first[0] ?? null;
  const [choice, setChoice] = useState<Choice | null>(
    start === null ? null : { id: start.id, label: `${start.code} · ${start.name}` },
  );
  const [editingSetup, setEditingSetup] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const location = locations.find((l) => l.id === choice?.id) ?? null;

  const changed = (words: string) => {
    setNotice({ kind: 'ok', text: words });
    void refresh();
  };

  const refresh = async () => {
    const res: FirstResult = await binLocationsAction();
    if (res.ok) setLocations(res.data.locations);
  };

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Bins and layout"
        intro="The zones, aisles, racks and bins inside each of your locations, so stock can be found on a shelf and not just in a building."
      />

      <Message notice={notice} />

      <div role="tablist" aria-label="Bins and layout" className="flex flex-wrap gap-2">
        {(
          [
            ['layout', 'Layout'],
            ['stock', 'Stock in bins'],
            ['pallets', 'Pallets'],
            ['faces', 'Pick faces'],
            ['rules', 'Put-away rules'],
            ['removal', 'Removal rules'],
            ['lots', 'Batches and expiry'],
            ['types', 'Bin types'],
            ['checks', 'Checks'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`bins-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`bins-panel-${id}`}
            className={tab === id ? primaryClass : buttonClass}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'types' || tab === 'lots' || tab === 'rules' || tab === 'removal' || tab === 'checks' ? (
        <div role="tabpanel" id={`bins-panel-${tab}`} aria-labelledby={`bins-tab-${tab}`}>
          <GlobalPanel tab={tab} may={may} lots={lots} rules={rules} />
        </div>
      ) : (
        <div
          role="tabpanel"
          id={`bins-panel-${tab}`}
          aria-labelledby={`bins-tab-${tab}`}
          className="space-y-4"
        >
          <div className="max-w-md">
            <ChoicePicker
              label="Location"
              source="stock-locations"
              choice={choice}
              onChoice={(c) => {
                setChoice(c);
                setEditingSetup(false);
              }}
              placeholder="Choose a location"
              required
            />
          </div>
          <TabBody
            tab={tab}
            location={location}
            may={may}
            move={move}
            goLive={goLive}
            tasks={tasks}
            onChanged={changed}
            editingSetup={editingSetup}
            setEditingSetup={setEditingSetup}
            refresh={refresh}
          />
        </div>
      )}
    </div>
  );
}

function GlobalPanel({
  tab,
  may,
  lots,
  rules,
}: {
  tab: 'lots' | 'types' | 'rules' | 'removal' | 'checks';
  may: boolean;
  lots: LotRights;
  rules: boolean;
}) {
  if (tab === 'lots') return <LotsPanel can={lots} />;
  if (tab === 'rules') return <PutawayRulesPanel can={{ manage: rules }} />;
  if (tab === 'removal') return <RemovalRulesPanel can={{ manage: rules }} />;
  if (tab === 'checks') return <BinChecksPanel may={may} />;
  return <BinTypesPanel may={may} />;
}

function TabBody({
  tab,
  location,
  may,
  move,
  goLive,
  tasks,
  onChanged,
  editingSetup,
  setEditingSetup,
  refresh,
}: {
  move: boolean;
  goLive: boolean;
  tasks: boolean;
  onChanged: (words: string) => void;
  tab: 'layout' | 'stock' | 'pallets' | 'faces';
  location: BinLocationView | null;
  may: boolean;
  editingSetup: boolean;
  setEditingSetup: (v: boolean) => void;
  refresh: () => Promise<void>;
}) {
  if (location === null) {
    return (
      <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
        Choose a location first.
      </p>
    );
  }
  if (tab === 'pallets') return <HandlingUnitsPanel key={location.id} location={location} canMove={move} />;
  if (tab === 'faces') return <PickFacesPanel key={location.id} location={location} may={may} mayRefill={tasks} />;
  if (tab === 'stock')
    return <StockInBinsPanel key={location.id} location={location} canMove={move} />;
  return (
    <LocationBody
      location={location}
      may={may}
      goLive={goLive}
      onChanged={onChanged}
      editingSetup={editingSetup}
      setEditingSetup={setEditingSetup}
      refresh={refresh}
    />
  );
}

function LocationBody({
  location,
  may,
  goLive,
  onChanged,
  editingSetup,
  setEditingSetup,
  refresh,
}: {
  goLive: boolean;
  onChanged: (words: string) => void;
  location: BinLocationView;
  may: boolean;
  editingSetup: boolean;
  setEditingSetup: (v: boolean) => void;
  refresh: () => Promise<void>;
}) {
  if (location.levels === null || editingSetup) {
    return (
      <section className={`${cardClass} space-y-3`} aria-label={`Set up ${location.code}`}>
        <h3 className="text-sm font-bold text-fg-strong">
          {location.levels === null
            ? `Set up bins in ${location.code}`
            : `Change the setup of ${location.code}`}
        </h3>
        {may ? (
          <BinSetupForm
            key={location.id}
            location={location}
            onCancel={location.levels === null ? null : () => setEditingSetup(false)}
            onSaved={() => {
              setEditingSetup(false);
              void refresh();
            }}
          />
        ) : (
          <p className="text-sm text-fg-muted">
            This location has no layout yet. Someone with permission to manage bins can set it up.
          </p>
        )}
      </section>
    );
  }
  return (
    <>
      <section
        className={`${cardClass} flex flex-wrap items-start justify-between gap-3`}
        aria-label="Setup"
      >
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm font-bold text-fg-strong">{location.levels.join(' › ')}</p>
          <p className="flex flex-wrap gap-1.5">
            <Chip tone="gray">Codes joined by {location.separator}</Chip>
            <Chip tone="gray">
              {HANDLING_WORDS[location.unavailableHandling] ?? location.unavailableHandling}
            </Chip>
            <Chip tone="gray">{PICKING_WORDS[location.picking] ?? location.picking}</Chip>
            <Chip tone={location.mode === 'off' ? 'amber' : 'green'}>
              {location.mode === 'off'
                ? 'Stock is not placed in bins yet'
                : 'Stock is placed in bins'}
            </Chip>
          </p>
          {goLive ? <BinModeControls location={location} onChanged={onChanged} /> : null}
        </div>
        {may ? (
          <button type="button" className={buttonClass} onClick={() => setEditingSetup(true)}>
            Change setup
          </button>
        ) : null}
      </section>
      <BinLayoutView key={location.id} location={location} may={may} />
    </>
  );
}
