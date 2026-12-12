// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { UnitReadout } from './UnitReadout';

afterEach(cleanup);

describe('UnitReadout', () => {
  it('shows the unit the picker gave for the chosen item, in a cell of its own', () => {
    render(<UnitReadout id="u1" label="Unit 1" choice={{ meta: { unit: 'KG' } }} />);
    expect(screen.getByLabelText('Unit 1').textContent).toBe('KG');
  });

  it('stays empty when no item is chosen or the item has no unit', () => {
    render(
      <>
        <UnitReadout id="a" label="Unit A" choice={null} />
        <UnitReadout id="b" label="Unit B" choice={{}} />
      </>,
    );
    expect(screen.getByLabelText('Unit A').textContent).toBe('');
    expect(screen.getByLabelText('Unit B').textContent).toBe('');
  });
});
