// @vitest-environment jsdom
// W3-R-01: a window whose code can't load shows a message instead of blanking the app.
import React, { Suspense, lazy } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

afterEach(() => cleanup());

vi.mock('../../firebase', () => ({ onAuthStateChanged: () => () => {}, db: {}, setUserRoleInDb: vi.fn(), initializeNewUser: vi.fn(), signOut: vi.fn() }));

describe('ModalBoundary', () => {
  it('catches a failed chunk load and keeps the rest of the page', async () => {
    const { __test } = await import('../../App');
    const Broken = lazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = render(<div><p>scoreboard</p><__test.LazyModal><Broken /></__test.LazyModal></div>);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(container.textContent).toContain('scoreboard');
    expect(container.textContent).toContain("This window couldn't open.");
  });
});

describe('W3-R-11: the error can be closed, and a failed chunk is retried', () => {
  it('Close calls the window close handler; Try again loads the chunk once it is reachable', async () => {
    const { ModalBoundary, preloadableLazy } = await import('../../components/ModalBoundary');
    const { fireEvent } = await import('@testing-library/react');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let online = false;
    const Win = preloadableLazy(() => online
      ? Promise.resolve({ default: () => <p>window body</p> })
      : Promise.reject(new Error('Failed to fetch dynamically imported module')), { preload: false });
    const onClose = vi.fn();
    const { container, getByText } = render(
      <ModalBoundary onClose={onClose}><Suspense fallback={null}><Win /></Suspense></ModalBoundary>);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(container.textContent).toContain("This window couldn't open.");
    online = true;
    await act(async () => { fireEvent.click(getByText('Try again')); await new Promise(r => setTimeout(r, 20)); });
    expect(container.textContent).toContain('window body');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a tab view shows the message in the page (no full-screen overlay)', async () => {
    const { ModalBoundary } = await import('../../components/ModalBoundary');
    const Broken = lazy(() => Promise.reject(new Error('offline')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = vi.fn();
    const { container } = render(<ModalBoundary inline><Suspense fallback={null}><Broken /></Suspense></ModalBoundary>);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(container.querySelector('.fixed')).toBeNull();
    const modal = render(<ModalBoundary onClose={onClose}><Suspense fallback={null}><Broken /></Suspense></ModalBoundary>);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(modal.container.querySelector('button') as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Try again');
    expect(container.textContent).not.toContain('Close');
  });
});
