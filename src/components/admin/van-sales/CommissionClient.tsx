'use client';

import { use, useState } from 'react';
import type { commissionPageAction, CommissionPage } from '@/server/domains/van-sales/actions';
import { LoadFailed, PageHeader } from '@/components/ui/screen-kit';
import { CommissionRules, CommissionSwitch } from './CommissionRules';
import { CommissionStatement, CommissionWork } from './CommissionStatement';

type Loaded = Awaited<ReturnType<typeof commissionPageAction>>;

export function CommissionClient({ firstPromise }: { firstPromise: ReturnType<typeof commissionPageAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body first={res.data} /> : <LoadFailed error={res.error} />;
}

function Body({ first }: { first: CommissionPage }) {
  const [screen, setScreen] = useState(first.screen);
  const [list, setList] = useState(first.list);
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader title="Commission" />
      <CommissionSwitch screen={screen} onScreen={setScreen} />
      <CommissionRules screen={screen} onScreen={setScreen} />
      <CommissionWork period={first.period} enabled={screen.enabled} onList={setList} />
      <CommissionStatement list={list} onList={setList} />
    </div>
  );
}
