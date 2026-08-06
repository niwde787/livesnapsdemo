import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import { GameStateProvider, useGameState } from './contexts/GameStateContext';
import LoginScreen from './components/LoginScreen';
import MainMenuScreen from './components/MainMenuScreen';
import WelcomeScreen from './components/WelcomeScreen';
import RoleSelectionScreen from './components/RoleSelectionScreen';
import { onAuthStateChanged, db, setUserRoleInDb, initializeNewUser } from './firebase';
import { SpinnerIcon } from './components/icons';
import { PlayType, GameStateContextType } from './types';
import TopHeader from './components/TopHeader';
import WeekDashboard from './components/WeekDashboard';
import Dashboard from './components/Dashboard';
import DepthChart from './components/PlayerTable';
import PlayLog from './components/PlayLog';
import FormationManager from './components/FormationManager';
import PlayDetailsModal from './components/PlayDetailsModal';
import EditPlayModal from './components/EditPlayModal';
import GameSummaryModal from './components/GameSummaryModal';
import QuarterSummaryModal from './components/QuarterSummaryModal';
import FormationEditorModal from './components/FormationEditorModal';
import ImportModal from './components/ImportModal';
import SettingsModal from './components/SettingsModal';
import WeekSelectorModal from './components/WeekSelectorModal';
import AddPlayerModal from './components/AddPlayerModal';
import PlayerStatusModal from './components/PlayerStatusModal';
import CoinTossModal from './components/CoinTossModal';
import FourthDownModal from './components/FourthDownModal';
import AddEventModal from './components/AddEventModal';
import ClockFab from './components/ClockFab';
import Toast from './components/Toast';
import WalkthroughModal from './components/WalkthroughModal';
import { BottomNavBar } from './components/BottomNavBar';
import SyncStatus from './components/SyncStatus';

const ViewerContainer = lazy(() => import('./components/ViewerContainer'));
const AdminContainer = lazy(() => import('./components/AdminContainer'));
const InsightsView = lazy(() => import('./components/InsightsView'));
const LeaderboardView = lazy(() => import('./components/LeaderboardView'));
const ReportsModal = lazy(() => import('./components/FinalizeGameModal'));

type PreAuthSyncState = 'idle' | 'offline';

const PreAuthFooter: React.FC = () => {
    const [version, setVersion] = useState('Live Snaps');
    const [versionDate, setVersionDate] = useState('');
    const [syncState, setSyncState] = useState<PreAuthSyncState>('idle');

    useEffect(() => {
        fetch('./metadata.json')
            .then(response => response.json())
            .then(data => {
                if (data && data.name) {
                    setVersion(data.name);
                }
                if (data && data.versionDate) {
                    setVersionDate(data.versionDate);
                }
            })
            .catch(() => setVersion('Live Snaps 9.05'));
    }, []);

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


const App: React.FC = () => {
    const [user, setUser] = useState<any | null>(null);
    const [isAuthLoading, setIsAuthLoading] = useState(true);
    const [onboardingStep, setOnboardingStep] = useState<'login' | 'role_selection' | 'welcome' | 'complete'>('login');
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
            if (authUser) {
                setUser(authUser);
                const userDoc = await db.collection('users').doc(authUser.uid).get();
                const userData = userDoc.data();

                if (userDoc.exists && userData?.role) {
                    setUserRole(userData.role);
                    if (userData.role === 'admin') {
                        setOnboardingStep('complete');
                    } else if (userData.role === 'coach' && userData.teamName) {
                        setOnboardingStep('complete');
                        setInitialShowWalkthrough(!userData.walkthroughCompleted);
                    } else if (userData.role === 'viewer') {
                        setOnboardingStep('complete');
                        setInitialShowWalkthrough(false); // No walkthrough for viewers
                    } else { // Has role but not setup (e.g. coach who bailed on team name)
                        setOnboardingStep('welcome');
                    }
                } else { // New user or user without a role
                     if (authPathRef.current) { // Use the ref to get the latest value
                        await setUserRoleInDb(authUser.uid, authPathRef.current, authUser.email);
                        setUserRole(authPathRef.current);
                        if (authPathRef.current === 'coach') {
                            setOnboardingStep('welcome');
                        } else { // viewer or admin
                            setOnboardingStep('complete');
                        }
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
            setIsAuthLoading(false);
        });
        return () => unsubscribe();
    }, []); // Dependency array is now empty to prevent re-subscribing.

    const handleSetAuthPath = (path: 'coach' | 'viewer' | 'admin', initialMode: 'login' | 'signup') => {
        setAuthPath(path);
        setInitialAuthMode(initialMode);
    };

    const handleRoleSelect = async (role: 'coach' | 'viewer' | 'admin') => {
        if (user) {
            setIsAuthLoading(true);
            await setUserRoleInDb(user.uid, role, user.email);
            setUserRole(role);
            if (role === 'coach') {
                setOnboardingStep('welcome');
            } else {
                setOnboardingStep('complete');
            }
            setIsAuthLoading(false);
        }
    };

    const handleTeamCreate = async (teamName: string, coachName: string, ageGroup: string) => {
        if (user) {
            await initializeNewUser(user.uid, teamName, coachName, user.email, ageGroup);
            setOnboardingStep('complete');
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
                <LoginScreen onBack={() => setAuthPath(null)} initialMode={initialAuthMode} />
                <PreAuthFooter />
            </>;
        }
        return <>
            <MainMenuScreen setAuthPath={handleSetAuthPath} />
            <PreAuthFooter />
        </>;
    }

    // Authenticated user flow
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
            <Suspense fallback={<div className="min-h-screen bg-[var(--bg-primary)] flex justify-center items-center"><SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)]" /></div>}>
                <ViewerContainer />
            </Suspense>
        );
    }

    if (userRole === 'admin') {
        return (
            <Suspense fallback={<div className="min-h-screen bg-[var(--bg-primary)] flex justify-center items-center"><SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)]" /></div>}>
                <AdminContainer user={user} />
            </Suspense>
        );
    }

    return null; // Should not be reached
};


const DynamicIconSpriteInjector: React.FC = () => {
    const { customIconSheet, defaultIconSheet } = useGameState();
    const svgContent = customIconSheet || defaultIconSheet;
  
    if (!svgContent) {
      return null;
    }
  
    // This div is hidden but makes the SVG symbols available to <use> tags throughout the app.
    return <div dangerouslySetInnerHTML={{ __html: svgContent }} style={{ display: 'none' }} />;
};

const AppContent: React.FC = () => {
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
                        <Suspense fallback={<div className="flex justify-center py-10"><SpinnerIcon className="w-8 h-8 text-[var(--accent-primary)] animate-spin" /></div>}>
                            <InsightsView />
                        </Suspense>
                    )}
                    {activeTab === 'leaderboards' && (
                        <Suspense fallback={<div className="flex justify-center py-10"><SpinnerIcon className="w-8 h-8 text-[var(--accent-primary)] animate-spin" /></div>}>
                            <LeaderboardView />
                        </Suspense>
                    )}
                </div>

                {editingPlayIndex !== null && modalRootElement && createPortal(
                    <EditPlayModal key={editingPlayIndex} />,
                    modalRootElement
                )}
                
                {isSummaryModalOpen && modalRootElement && createPortal(
                    <GameSummaryModal />,
                    modalRootElement
                )}
                
                {isReportsModalOpen && modalRootElement && createPortal(
                    <Suspense fallback={<div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center"><SpinnerIcon className="w-12 h-12 text-[var(--accent-primary)] animate-spin" /></div>}>
                        <ReportsModal />
                    </Suspense>,
                    modalRootElement
                )}

                {isQuarterSummaryModalOpen && modalRootElement && createPortal(
                    <QuarterSummaryModal />,
                    modalRootElement
                )}

                 {editingFormation && modalRootElement && createPortal(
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
                    />,
                    modalRootElement
                )}

                {isImportModalOpen && modalRootElement && createPortal(
                    <ImportModal />,
                    modalRootElement
                )}

                {isSettingsModalOpen && modalRootElement && createPortal(
                    <SettingsModal
                        isOpen={isSettingsModalOpen}
                        onClose={() => setIsSettingsModalOpen(false)}
                    />,
                    modalRootElement
                )}
                 {isWeekSelectorModalOpen && modalRootElement && createPortal(
                    <WeekSelectorModal />,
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
                    <AddEventModal />,
                    modalRootElement
                )}
                {isAddPlayerModalOpen && modalRootElement && createPortal(
                    <AddPlayerModal onClose={() => setIsAddPlayerModalOpen(false)} onAddPlayer={handleAddPlayer} />,
                    modalRootElement
                )}
                {editingPlayer && modalRootElement && createPortal(
                    <PlayerStatusModal 
                        player={editingPlayer} 
                        onClose={() => setEditingPlayer(null)} 
                        onSave={(id, updates) => { handleUpdatePlayer(id, updates); setEditingPlayer(null); }} 
                        onDelete={(id) => { handleDeletePlayer(id); setEditingPlayer(null); }} 
                    />,
                    modalRootElement
                )}
            </div>

            {activeTab === 'game' && <ClockFab />}

            {toast && modalRootElement && createPortal(
                <Toast />,
                modalRootElement
            )}

            {showWalkthrough && modalRootElement && createPortal(<WalkthroughModal />, modalRootElement)}

            <BottomNavBar />
        </div>
    );
};


export default App;