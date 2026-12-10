import React, { lazy } from 'react';

// Split-out windows and views (HLT-03), preloaded after start-up so they still open offline or
// after a deploy, and an error boundary for when one can't load anyway (W3-R-01, W3-R-11).

// React.lazy remembers a failed load forever, so a failed chunk gets a fresh lazy component
// after the boundary is closed or the connection comes back (W3-R-11).
type LazyEntry = { load: () => Promise<unknown>; preload: boolean; loaded: boolean; failed: boolean; make: () => void; comp: React.ComponentType<any> };
const lazyEntries: LazyEntry[] = [];
export function preloadableLazy<T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>, options: { preload?: boolean } = {}) {
    const entry: LazyEntry = {
        load, preload: options.preload !== false, loaded: false, failed: false, comp: null as any,
        make: () => {
            entry.comp = lazy(() => load().then(m => { entry.loaded = true; return m; }, err => { entry.failed = true; throw err; }));
        },
    };
    entry.make();
    lazyEntries.push(entry);
    const Retryable = (props: any) => React.createElement(entry.comp, props);
    return Retryable as unknown as T;
}
/** Give every chunk that failed to load a fresh lazy component, so the next render retries it. */
export const resetFailedLazyChunks = () => { lazyEntries.forEach(e => { if (e.failed) { e.failed = false; e.make(); } }); };
/** Fetch the coach's lazy chunks now. A failed fetch is retried when the connection comes back. */
export const preloadLazyChunks = () => {
    lazyEntries.forEach(e => {
        if (!e.preload || e.loaded) return;
        e.load().then(() => { e.loaded = true; }, () => {});
    });
};


type BoundaryProps = { children: React.ReactNode; onClose?: () => void; inline?: boolean };
export class ModalBoundary extends React.Component<BoundaryProps, { failed: boolean }> {
    declare props: Readonly<BoundaryProps>;
    declare state: { failed: boolean };
    declare setState: (state: { failed: boolean }) => void;
    constructor(props: BoundaryProps) { super(props); this.state = { failed: false }; }
    static getDerivedStateFromError() { return { failed: true }; }
    componentDidCatch(error: unknown) { console.error('A window failed to load:', error); }
    private retry = () => { resetFailedLazyChunks(); this.setState({ failed: false }); };
    private close = () => { resetFailedLazyChunks(); this.props.onClose?.(); this.setState({ failed: false }); };
    render() {
        if (!this.state.failed) return this.props.children;
        const panel = (
            <div className="glass-effect rounded-2xl p-6 max-w-sm w-full text-center" role="alert">
                <p className="text-[var(--text-primary)] font-bold mb-2">This window couldn't open.</p>
                <p className="text-sm text-[var(--text-secondary)] mb-4">Check the connection and try again. Your game data is saved.</p>
                <div className="flex gap-2">
                    {this.props.onClose && (
                        <button type="button" onClick={this.close} className="flex-1 py-2 px-4 bg-white/10 text-[var(--text-primary)] font-bold rounded-lg">Close</button>
                    )}
                    <button type="button" onClick={this.retry} className="flex-1 py-2 px-4 bg-[var(--accent-primary)] text-white font-bold rounded-lg">Try again</button>
                </div>
            </div>
        );
        // A tab view shows the message in the page, so the nav bar stays usable. W3-R-11
        if (this.props.inline) return <div className="flex justify-center py-10 px-4">{panel}</div>;
        return <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center p-4 z-50">{panel}</div>;
    }
}
