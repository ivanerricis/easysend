import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Progress } from './progress';

describe('Progress', () => {
  it('tells assistive technology its value', () => {
    render(<Progress value={40} aria-label="Space used" />);
    const bar = screen.getByRole('progressbar', { name: 'Space used' });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('data-state', 'loading');
  });
});
