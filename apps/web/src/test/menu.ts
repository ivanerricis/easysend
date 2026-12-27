import { fireEvent, screen } from '@testing-library/react';

/** Opens the actions menu ("Actions for ...", or the given title) with the keyboard. */
export async function openActions(title?: string): Promise<HTMLElement> {
  const trigger = await screen.findByRole('button', {
    name: title ? `Actions for ${title}` : /^Actions for /,
  });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.findByRole('menu');
}

export async function chooseAction(name: string, title?: string): Promise<void> {
  await openActions(title);
  fireEvent.click(screen.getByRole('menuitem', { name }));
}
