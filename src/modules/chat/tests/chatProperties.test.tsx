import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { normalizeAppearance, type AppearancePreferences } from '@/shared/appearance';
import ChatBackground from '@/shared/components/ChatBackground';
import { AppearanceProvider, useChatBackground } from '@/shared/context/AppearanceContext';
import { ThemeProvider } from '@/shared/context/ThemeContext';
import { readUserPreference, resetUserPreferences } from '@/shared/userSettings';
import ChatProperties from '@/modules/chat/ChatProperties';

const upload = vi.hoisted(() => vi.fn());
vi.mock('@/shared/uploadChatBackground', () => ({ uploadChatBackground: upload }));
vi.mock('@/shared/api', () => ({
  api: {
    user: { preferences: async () => new Response('{}'), savePreferences: async () => new Response('{}') },
    assets: { image: async () => new Response('picture') },
  },
}));

const stored = () => readUserPreference<AppearancePreferences>('appearance', null as never);
const choose = async (name: string) => {
  upload.mockResolvedValueOnce(name);
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'mare.jpg')] } });
  await waitFor(() => expect(screen.getAllByRole('slider').length).toBe(2));
};
const openProperties = () => {
  fireEvent.contextMenu(screen.getByTestId('chat'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Proprietà della chat…' }));
};
const Shown = ({ session, project }: { session: string; project: string }) => (
  <output>{`${session}=${useChatBackground(session, project).image}`}</output>
);

beforeEach(async () => {
  localStorage.clear();
  resetUserPreferences();
  URL.createObjectURL = () => 'blob:mare';
  await i18n.changeLanguage('it');
  render(
    <ThemeProvider><AppearanceProvider>
      <ChatProperties sessionId="s1" projectId="p1"><div data-testid="chat">testo <a href="/x">link</a></div></ChatProperties>
      <Shown session="s1" project="p1" /><Shown session="s2" project="p1" /><Shown session="s3" project="p2" />
    </AppearanceProvider></ThemeProvider>,
  );
});
afterEach(() => { cleanup(); upload.mockReset(); });

test('a background goes to the session, its project or all chats, and the narrowest one shows', async () => {
  const shown = () => [...document.querySelectorAll('output')].map((item) => item.textContent);
  openProperties();
  await choose('sessione.webp');
  expect(shown()).toEqual(['s1=sessione.webp', 's2=null', 's3=null']);

  fireEvent.click(screen.getByRole('radio', { name: 'Tutte le chat' }));
  await choose('tutte.webp');
  fireEvent.click(screen.getByRole('radio', { name: 'Tutto il progetto' }));
  await choose('progetto.webp');
  await waitFor(() => expect(shown()).toEqual(['s1=sessione.webp', 's2=progetto.webp', 's3=tutte.webp']));

  fireEvent.click(screen.getByRole('radio', { name: 'Questa sessione' }));
  fireEvent.change(screen.getByRole('slider', { name: "Trasparenza dell'immagine" }), { target: { value: '60' } });
  expect(stored().ownBackgrounds['session:s1']).toEqual({ image: 'sessione.webp', imageTransparency: 60, columnOpacity: 85 });
  expect(stored().chatBackground.imageTransparency).toBe(30);
  fireEvent.click(screen.getByRole('button', { name: 'Togli questa scelta' }));
  expect(shown()).toEqual(['s1=progetto.webp', 's2=progetto.webp', 's3=tutte.webp']);

  // A session can also go without the picture of the others.
  fireEvent.click(screen.getByRole('button', { name: 'Rimuovi' }));
  expect(shown()[0]).toBe('s1=null');
});

test('a link keeps the menu of the browser', () => {
  fireEvent.contextMenu(screen.getByText('link'));
  expect(screen.queryAllByRole('menuitem').length).toBe(0);
});

test('a failed upload is said and changes nothing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  openProperties();
  upload.mockRejectedValue(new Error('no'));
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'a.txt')] } });
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(stored() ?? null).toBeNull();
});

test('the sliders set how the picture and the column show', async () => {
  render(<ChatBackground background={{ image: 'mare.webp', imageTransparency: 60, columnOpacity: 25 }} />);
  await waitFor(() => expect(document.querySelectorAll('[data-chat-background]').length).toBe(1));
  const layers = document.querySelector('[data-chat-background]')?.children as HTMLCollectionOf<HTMLElement>;
  expect([layers[0].style.opacity, layers[1].style.opacity]).toEqual(['0.4', '0.25']);
});

test('stored values out of range are brought back in it', () => {
  const broken = { image: 3, imageTransparency: 140, columnOpacity: 'x' };
  const fixed = { image: null, imageTransparency: 100, columnOpacity: 85 };
  expect(normalizeAppearance({ chatBackground: broken, ownBackgrounds: { 'session:a': broken } }))
    .toMatchObject({ chatBackground: fixed, ownBackgrounds: { 'session:a': fixed } });
});
