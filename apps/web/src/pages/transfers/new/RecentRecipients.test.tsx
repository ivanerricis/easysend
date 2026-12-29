import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useForm, useWatch } from 'react-hook-form';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { DEFAULT_FORM_VALUES, type TransferFormValues } from './form';
import { RecentRecipients } from './RecentRecipients';

const items = Array.from({ length: 7 }, (_, i) => `person${i}@example.com`);

function Form() {
  const form = useForm<TransferFormValues>({ defaultValues: DEFAULT_FORM_VALUES });
  const recipients = useWatch({ control: form.control, name: 'recipients' });
  return (
    <>
      <input aria-label="address" {...form.register('recipientInput')} />
      <output>{recipients.join(' ')}</output>
      <RecentRecipients form={form} />
    </>
  );
}

const list = () => screen.findByRole('list', { name: 'Recent recipients' });

describe('RecentRecipients', () => {
  it('shows the latest three, filters while typing and adds with one tap', async () => {
    renderWithProviders(<Form />, { routes: { 'GET /api/me/recipients': { items } } });
    expect(within(await list()).getAllByRole('listitem')).toHaveLength(3);

    fireEvent.change(screen.getByLabelText('address'), { target: { value: 'PERSON6' } });
    fireEvent.click(await screen.findByRole('button', { name: 'person6@example.com' }));
    expect(screen.getByRole('status')).toHaveTextContent('person6@example.com');
    expect(screen.getByLabelText('address')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'person6@example.com' })).not.toBeInTheDocument();
  });

  it('stops suggesting an address', async () => {
    let left = items.slice(0, 2);
    renderWithProviders(<Form />, {
      routes: {
        'GET /api/me/recipients': () => ({ items: left }),
        'POST /api/me/recipients/forget': () => {
          left = left.slice(1);
          return null;
        },
      },
    });
    await list();
    fireEvent.click(screen.getByRole('button', { name: 'Stop suggesting person0@example.com' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'person0@example.com' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'person1@example.com' })).toBeInTheDocument();
  });

  it('shows nothing without addresses', async () => {
    const { container } = renderWithProviders(<Form />, {
      routes: { 'GET /api/me/recipients': { items: [] } },
    });
    await waitFor(() => expect(container.querySelector('input')).toBeInTheDocument());
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});
