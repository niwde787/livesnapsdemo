import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import { GameStateProvider, useGameState } from './contexts/GameStateContext';
import LoginScreen from './components/LoginScreen';
import MainMenuScreen from './components/MainMenuScreen';
import WelcomeScreen from './components/WelcomeScreen';
import RoleSelectionScreen from './components/RoleSelectionScreen';
import { onAuthStateChanged, db, setUserRoleInDb, initializeNewUser, signOut } from './firebase';
import { SpinnerIcon } from './components/icons';
import { ModalBoundary, preloadableLazy, preloadLazyChunks, resetFailedLazyChunks } from './components/ModalBoundary';
import { PlayType, GameStateContextType } from './types';
import { sanitizeIconSheet } from './utils';
import TopHeader from './components/TopHeader';
import WeekDashboard from './components/WeekDashboard';
import Dashboard from './components/Dashboard';
import DepthChart from './components/PlayerTable';
import PlayLog from './components/PlayLog';
import FormationManager from './components/FormationManager';
import PlayDetailsModal from './components/PlayDetailsModal';
import EditPlayModal from './components/EditPlayModal';
import AddPlayerModal from './components/AddPlayerModal';
import CoinTossModal from './components/CoinTossModal';
import FourthDownModal from './components/FourthDownModal';
import ClockFab from './components/ClockFab';
import Toast from './components/Toast';
import { BottomNavBar } from './components/BottomNavBar';
import SyncStatus from './components/SyncStatus';

// Modals and big views load separately to keep the main bundle smaller (HLT-03). They are all
// preloaded in the background right after start-up, so they open instantly and keep working
// offline or after a deploy (W3-R-01).
const GameSummaryModal = preloadableLazy(() => import('./components/GameSummaryModal'));
const QuarterSummaryModal = preloadableLazy(() => import('./components/QuarterSummaryModal'));
const FormationEditorModal = preloadableLazy(() => import('./components/FormationEditorModal'));
const ImportModal = preloadableLazy(() => import('./components/ImportModal'));
const SettingsModal = preloadableLazy(() => import('./components/SettingsModal'));
const WeekSelectorModal = preloadableLazy(() => import('./components/WeekSelectorModal'));
const PlayerStatusModal = preloadableLazy(() => import('./components/PlayerStatusModal'));
const AddEventModal = preloadableLazy(() => import('./components/AddEventModal'));
const WalkthroughModal = preloadableLazy(() => import('./components/WalkthroughModal'));
const ViewerContainer = preloadableLazy(() => import('./components/ViewerContainer'), { preload: false });
const AdminContainer = preloadableLazy(() => import('./components/AdminContainer'), { preload: false });
const InsightsView = preloadableLazy(() => import('./components/InsightsView'));
const LeaderboardView = preloadableLazy(() => import('./components/LeaderboardView'));
const ReportsModal = preloadableLazy(() => import('./components/FinalizeGameModal'));

type PreAuthSyncState = 'idle' | 'offline';

const PreAuthFooter: React.FC = () => {
    // Version is built in from metadata.json (the fetch failed in production and showed an old fallback). HLT-13
    const version = __APP_VERSION__;
    const versionDate = '';
    const [syncState, setSyncState] = useState<PreAuthSyncState>('idle');


    useEffect(() => {
        const updateOnlineStatus = () => {
            setSyncState(navigator.onLine ? 'idle' : 'offline');
        };

        window.addEventListener('online', updateOnlineStatus);
        window.addEventListener('offline', updateOnlineStatus);
        
        updateOnlineStatus();

        return () => {
            window.removeEventListener('online', updateOnlineStatus);
            window.removeEventListener('offline', updateOnlineStatus);
        };
    }, []);

    return (
        <footer className="fixed bottom-0 left-0 right-0 p-4 flex justify-center items-center text-xs text-[var(--text-secondary)] gap-4 backdrop-blur-sm bg-[var(--bg-primary)]/50">
            <span>{version} {versionDate && `(${versionDate})`}</span>
            <SyncStatus syncState={syncState} />
        </footer>
    );
};


const AccountMessage: React.FC<{ title: string; message: string; actionLabel: string; onAction: () => void }> = ({ title, message, actionLabel, onAction }) => (
    <div className="min-h-screen bg-[var(--bg-primary)] flex justify-center items-center p-4">
        <div className="glass-effect rounded-2xl p-8 shadow-2xl max-w-sm w-full text-center">
            <h2 className="text-xl font-bold text-[var(--text-primary)] mb-3">{title}</h2>
            <p className="text-sm text-[var(--text-secondary)] mb-6">{message}</p>
            <button
                onClick={onAction}
                className="w-full py-3 px-4 bg-[var(--accent-primary)] text-white font-bold rounded-lg hover:bg-[var(--accent-primary-hover)]"
            >
                {actionLabel}
            </button>
        </div>
    </div>
);

const App: React.FC = () => {
    const [user, setUser] = useState<any | null>(null);
    const [isAuthLoading, setIsAuthLoading] = useState(true);
    const [onboardingStep, setOnboardingStep] = useState<'login' | 'role_selection' | 'welcome' | 'complete' | 'admin_not_activated'>('login');
    const [authError, setAuthError] = useState<string | null>(null);
    const [userRole, setUserRole] = useState<'coach' | 'viewer' | 'admin' | null>(null);
    const [initialShowWalkthrough, setInitialShowWalkthrough] = useState(false);
    const [authPath, setAuthPath] = useState<'coach' | 'viewer' | 'admin' | null>(null);
    const [initialAuthMode, setInitialAuthMode] = useState<'login' | 'signup'>('login');

    // Use a ref to track the authPath so the onAuthStateChanged listener doesn't need to be re-bound.
    const authPathRef = useRef(authPath);
    useEffect(() => {
        authPathRef.current = authPath;
    }, [authPath]);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(async (authUser: any) => {
            setIsAuthLoading(true);
            setAuthError(null);
            try {
                if (authUser) {
                    setUser(authUser);
                    const userDoc = await db.collection('users').doc(authUser.uid).get();
                    const userData = userDoc.data();

                    // Admin access is granted only by a server-set custom claim,
                    // never by the role field in Firestore. (Wave 0 / SEC-01, SEC-02)
                    const tokenResult = await authUser.getIdTokenResult(); // cached token; new grants apply after re-sign-in
                    const hasAdminClaim = tokenResult.claims?.admin === true;

                    if (hasAdminClaim) {
                        setUserRole('admin');
                        setOnboardingStep('complete');
                    } else if (userDoc.exists && userData?.role) {
                        if (userData.role === 'admin') {
                            setUserRole(null);
                            setOnboardingStep('admin_not_activated');
                        } else if (userData.role === 'coach' && userData.teamName) {
                            setUserRole('coach');
                            setOnboardingStep('complete');
                            setInitialShowWalkthrough(!userData.walkthroughCompleted);
                        } else if (userData.role === 'viewer') {
                            setUserRole('viewer');
                            setOnboardingStep('complete');
                            setInitialShowWalkthrough(false); // No walkthrough for viewers
                        } else { // Has role but not setup (e.g. coach who bailed on team name)
                            setUserRole(userData.role);
                            setOnboardingStep('welcome');
                        }
                    } else { // New user or user without a role
                        const path = authPathRef.current;
                        if (path === 'coach' || path === 'viewer') {
                            await setUserRoleInDb(authUser.uid, path, authUser.email);
                            setUserRole(path);
                            setOnboardingStep(path === 'coach' ? 'welcome' : 'complete');
                        } else if (path === 'admin') {
                            // Signed in through the Admin Portal but has no account record:
                            // admins are created by an existing admin, never self-registered.
                            setOnboardingStep('admin_not_activated');
                        } else {
                            // Edge case: user exists in auth, but not in our DB, and didn't come from MainMenu
                            setOnboardingStep('role_selection');
                        }
                    }
                } else {
                    setUser(null);
                    setUserRole(null);
                    setOnboardingStep('login');
                    setAuthPath(null); // Reset path on logout
                }
            } catch (error: any) {
                console.error("Error loading account:", error);
                setAuthError(error?.message || 'Could not load your account. Check your connection and try again.');
            } finally {
                setIsAuthLoading(false);
            }
        });
        return () => unsubscribe();
    }, []); // Dependency array is now empty to prevent re-subscribing.

    const handleSetAuthPath = (path: 'coach' | 'viewer' | 'admin', initialMode: 'login' | 'signup') => {
        setAuthPath(path);
        setInitialAuthMode(initialMode);
    };

    const handleRoleSelect = async (role: 'coach' | 'viewer' | 'admin') => {
        if (role === 'admin') return; // Admin can never be self-selected.
        if (user) {
            setIsAuthLoading(true);
            try {
                await setUserRoleInDb(user.uid, role, user.email);
                setUserRole(role);
                if (role === 'coach') {
                    setOnboardingStep('welcome');
                } else {
                    setOnboardingStep('complete');
                }
            } catch (error: any) {
                console.error('Could not save role:', error);
                setAuthError(error?.message || 'Could not save your choice. Check your connection and try again.');
            } finally {
                setIsAuthLoading(false);
            }
        }
    };

    const handleTeamCreate = async (teamName: string, coachName: string, ageGroup: string) => {
        if (user) {
            try {
                await initializeNewUser(user.uid, teamName, coachName, user.email, ageGroup);
                setOnboardingStep('complete');
            } catch (error: any) {
                // WelcomeScreen shows this inline and keeps what the coach typed. W1-R-12
                console.error('Could not create team:', error);
                throw error;
            }
        }
    };

    if (isAuthLoading) {
        return (
            <div className="min-h-screen bg-[var(--bg-primary)] flex justify-center items-center">
                <SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)]" />
            </div>
        );
    }
    
    // New pre-authentication flow
    if (!user) {
        if (authPath) {
            return <>
                <LoginScreen onBack={() => setAuthPath(null)} initialMode={initialAuthMode} allowSignUp={authPath !== 'admin'} />
                <PreAuthFooter />
            </>;
        }
        return <>
            <MainMenuScreen setAuthPath={handleSetAuthPath} />
            <PreAuthFooter />
        </>;
    }

    // Authenticated user flow
    if (authError) {
        return <AccountMessage
            title="Couldn't load your account"
            message={authError}
            actionLabel="Try again"
            onAction={() => window.location.reload()}
        />;
    }
    if (onboardingStep === 'admin_not_activated') {
        return <AccountMessage
            title="Admin access not activated"
            message="This account does not have admin access. Admin accounts are created by an existing administrator."
            actionLabel="Sign out"
            onAction={() => { signOut().finally(() => window.location.reload()); }}
        />;
    }
    if (onboardingStep === 'role_selection') return <>
        <RoleSelectionScreen onRoleSelect={handleRoleSelect} />
        <PreAuthFooter />
    </>;
    if (onboardingStep === 'welcome') return <>
        <WelcomeScreen onTeamCreate={handleTeamCreate} />
        <PreAuthFooter />
    </>;

    // Final 'complete' state render
    if (userRole === 'coach') {
      return (
          <GameStateProvider user={user} initialShowWalkthrough={initialShowWalkthrough}>
              <AppContent />
          </GameStateProvider>
      );
    }

    if (userRole === 'viewer') {
        return (
            <ModalBoundary><Suspense fallback={<div className="min-h-screen bg-[var(--bg-primary)] flex justify-center items-center"><SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)]" /></div>}>
                <ViewerContainer />
            </Suspense></ModalBoundary>
        );
    }

    if (userRole === 'admin') {
        return (
            <ModalBoundary><Suspense fallback={<div className="min-h-screen bg-[var(--bg-primary)] flex justify-center items-center"><SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)]" /></div>}>
                <AdminContainer user={user} />
            </Suspense></ModalBoundary>
        );
    }

    return null; // Should not be reached
};


/** If a window's code can't load (offline, or an old tab after a deploy), show a message instead
 * of blanking the whole app. W3-R-01 */
const LazyModal: React.FC<{ children: React.ReactNode; onClose?: () => void }> = ({ children, onClose }) => (
    <ModalBoundary onClose={onClose}><Suspense fallback={<ModalFallback />}>{children}</Suspense></ModalBoundary>
);

const ModalFallback: React.FC = () => (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center">
        <SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)] animate-spin" />
    </div>
);

const DynamicIconSpriteInjector: React.FC = () => {
    const { customIconSheet, defaultIconSheet } = useGameState();
    const svgContent = customIconSheet || defaultIconSheet;
    // The custom sheet is user-supplied, so it is sanitized before it reaches the page. SEC-06
    const safeSvg = useMemo(() => sanitizeIconSheet(svgContent), [svgContent]);
  
    if (!safeSvg) {
      return null;
    }
  
    // This div is hidden but makes the SVG symbols available to <use> tags throughout the app.
    return <div dangerouslySetInnerHTML={{ __html: safeSvg }} style={{ display: 'none' }} />;
};

const AppContent: React.FC = () => {
    // Load the rest of the app's code in the background shortly after start-up. W3-R-01
    useEffect(() => {
        const t = window.setTimeout(preloadLazyChunks, 1500);
        const onOnline = () => { resetFailedLazyChunks(); preloadLazyChunks(); };
        window.addEventListener('online', onOnline);
        return () => { window.clearTimeout(t); window.removeEventListener('online', onOnline); };
    }, []);
    const {
        activeTab,
        animationClass,
        isPlayDetailsModalOpen,
        editingPlayIndex,
        isSummaryModalOpen,
        isReportsModalOpen,
        isQuarterSummaryModalOpen,
        editingFormation,
        setEditingFormation,
        handleSaveFormation,
        handleDeleteFormation,
        players,
        offenseFormations,
        defenseFormations,
        specialTeamsFormations,
        isImportModalOpen,
        isSettingsModalOpen,
        setIsSettingsModalOpen,
        isAddEventModalOpen,
        isAddPlayerModalOpen,
        setIsAddPlayerModalOpen,
        editingPlayer,
        setEditingPlayer,
        handleUpdatePlayer,
        handleDeletePlayer,
        handleAddPlayer,
        mainPaddingClass,
        toast,
        isCoinTossModalOpen,
        isFourthDownModalOpen,
        showWalkthrough,
        isWeekSelectorModalOpen,
        navBarPosition,
        setIsSummaryModalOpen,
        setIsReportsModalOpen,
        startNextQuarter,
        setIsImportModalOpen,
        setIsWeekSelectorModalOpen,
        setIsAddEventModalOpen,
        handleCompleteWalkthrough,
    } = useGameState();

    const [modalRootElement, setModalRootElement] = useState<HTMLElement | null>(null);

    useEffect(() => {
        setModalRootElement(document.getElementById('modal-root') || document.body);
    }, []);

    const formationToEdit = useMemo(() => {
        if (!editingFormation || editingFormation.isCreating || !editingFormation.name) {
            return undefined;
        }
        switch (editingFormation.playType) {
            case PlayType.Offense:
                return offenseFormations[editingFormation.name];
            case PlayType.Defense:
                return defenseFormations[editingFormation.name];
            case PlayType.SpecialTeams:
                return specialTeamsFormations[editingFormation.name];
            default:
                return undefined;
        }
    }, [editingFormation, offenseFormations, defenseFormations, specialTeamsFormations]);


    return (
        <div className={`font-sans h-[100dvh] w-full max-w-[1920px] mx-auto shadow-[0_0_40px_rgba(0,0,0,0.5)] bg-[var(--bg-primary)] text-[var(--text-primary)] transition-colors duration-300 ${mainPaddingClass} flex flex-col overflow-hidden`}>
            <DynamicIconSpriteInjector />
            <TopHeader />
            <div className={`w-full px-2 sm:px-4 pt-16 flex-grow flex flex-col min-h-0 ${activeTab !== 'overview' ? 'overflow-y-auto' : 'overflow-hidden'}`}>
                
                <div className={`${animationClass} flex-grow min-h-0 ${activeTab === 'overview' ? 'py-2' : 'py-4'}`}>
                    {activeTab === 'overview' && <WeekDashboard />}
                    {activeTab === 'game' && <Dashboard />}
                    {activeTab === 'roster' && <DepthChart />}
                    {activeTab === 'play-log' && <PlayLog />}
                    {activeTab === 'formations' && <FormationManager />}
                    {activeTab === 'insights' && (
                        <ModalBoundary inline><Suspense fallback={<div className="flex justify-center py-10"><SpinnerIcon className="w-8 h-8 text-[var(--accent-primary)] animate-spin" /></div>}>
                            <InsightsView />
                        </Suspense></ModalBoundary>
                    )}
                    {activeTab === 'leaderboards' && (
                        <ModalBoundary inline><Suspense fallback={<div className="flex justify-center py-10"><SpinnerIcon className="w-8 h-8 text-[var(--accent-primary)] animate-spin" /></div>}>
                            <LeaderboardView />
                        </Suspense></ModalBoundary>
                    )}
                </div>

                {editingPlayIndex !== null && modalRootElement && createPortal(
                    <EditPlayModal key={editingPlayIndex} />,
                    modalRootElement
                )}
                
                {isSummaryModalOpen && modalRootElement && createPortal(
                    <LazyModal onClose={() => setIsSummaryModalOpen(false)}>
                    <GameSummaryModal />
                    </LazyModal>,
                    modalRootElement
                )}
                
                {isReportsModalOpen && modalRootElement && createPortal(
                    <ModalBoundary onClose={() => setIsReportsModalOpen(false)}><Suspense fallback={<div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center"><SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)] animate-spin" /></div>}>
                        <ReportsModal />
                    </Suspense></ModalBoundary>,
                    modalRootElement
                )}

                {isQuarterSummaryModalOpen && modalRootElement && createPortal(
                    <LazyModal onClose={() => { startNextQuarter(); }}>
                    <QuarterSummaryModal />
                    </LazyModal>,
                    modalRootElement
                )}

                 {editingFormation && modalRootElement && createPortal(
                    <LazyModal onClose={() => setEditingFormation(null)}>
                    <FormationEditorModal
                        isOpen={!!editingFormation}
                        onClose={() => setEditingFormation(null)}
                        onSave={handleSaveFormation}
                        onDelete={handleDeleteFormation}
                        playType={editingFormation.playType}
                        allPlayers={players}
                        isCreating={editingFormation.isCreating}
                        formationToEdit={formationToEdit}
                        originalFormationName={editingFormation.name}
                    />
                    </LazyModal>,
                    modalRootElement
                )}

                {isImportModalOpen && modalRootElement && createPortal(
                    <LazyModal onClose={() => setIsImportModalOpen(false)}>
                    <ImportModal />
                    </LazyModal>,
                    modalRootElement
                )}

                {isSettingsModalOpen && modalRootElement && createPortal(
                    <LazyModal onClose={() => setIsSettingsModalOpen(false)}>
                    <SettingsModal
                        isOpen={isSettingsModalOpen}
                        onClose={() => setIsSettingsModalOpen(false)}
                    />
                    </LazyModal>,
                    modalRootElement
                )}
                 {isWeekSelectorModalOpen && modalRootElement && createPortal(
                    <LazyModal onClose={() => setIsWeekSelectorModalOpen(false)}>
                    <WeekSelectorModal />
                    </LazyModal>,
                    modalRootElement
                )}
                {isCoinTossModalOpen && modalRootElement && createPortal(
                    <CoinTossModal />,
                    modalRootElement
                )}
                {isFourthDownModalOpen && modalRootElement && createPortal(
                    <FourthDownModal />,
                    modalRootElement
                )}
                 {isAddEventModalOpen && modalRootElement && createPortal(
                    <LazyModal onClose={() => setIsAddEventModalOpen(false)}>
                    <AddEventModal />
                    </LazyModal>,
                    modalRootElement
                )}
                {isAddPlayerModalOpen && modalRootElement && createPortal(
                    <AddPlayerModal onClose={() => setIsAddPlayerModalOpen(false)} onAddPlayer={handleAddPlayer} />,
                    modalRootElement
                )}
                {editingPlayer && modalRootElement && createPortal(
                    <LazyModal onClose={() => setEditingPlayer(null)}>
                    <PlayerStatusModal 
                        player={editingPlayer} 
                        onClose={() => setEditingPlayer(null)} 
                        onSave={(id, updates) => { handleUpdatePlayer(id, updates); setEditingPlayer(null); }} 
                        onDelete={(id) => { handleDeletePlayer(id); setEditingPlayer(null); }} 
                    />
                    </LazyModal>,
                    modalRootElement
                )}
            </div>

            {activeTab === 'game' && <ClockFab />}

            {toast && modalRootElement && createPortal(
                <Toast />,
                modalRootElement
            )}

            {showWalkthrough && modalRootElement && createPortal(<LazyModal onClose={() => { handleCompleteWalkthrough(); }}><WalkthroughModal /></LazyModal>, modalRootElement)}

            <BottomNavBar />
        </div>
    );
};


export default App;
/** Exposed for unit tests only. */
export const __test = { LazyModal };
