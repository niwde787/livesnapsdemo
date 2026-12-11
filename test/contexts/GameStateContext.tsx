import React, { createContext, useState, useEffect, useCallback, useMemo, useRef, useContext, ReactNode } from 'react';
import { Player, Play, PlayType, PlayerStatus, ActiveTab, FormationCollection, ParsedRosterUpdate, ParsedFormation, ParsedOpponentUpdate, WeekData, Formation, PlayResult, Highlight, QuarterSummaryData, FormationStats, FormationPosition, NavBarPosition, ScoreboardProps, PlayerStats, CustomFormations, SelectablePlayType, Theme, CustomTheme, AiSummary, Drive, GameStateContextType, SerializablePlay, StoredGameState, AgeDivision } from '../types';
import { db, listenToGameState, saveGameStateToFirebase, listenToUserSettings, saveUserSettingsToFirebase, addPlayerToAllWeeks, updatePlayerInAllWeeks, updateRosterForAllWeeks, firestore, deletePlayerFromAllWeeks, saveSchedule, signOut, savePlay, deletePlay, resetPlaysForWeek, markWalkthroughCompleted, deleteWeekCompletely, deleteAllPlaysForWeek, removeWeekFromSchedule, isWeekIdUnused, saveWeekResult, clearWeekResult } from '../firebase';
import { nextWeekId, resolveAutoTouchdown, shouldConvertToTurnoverOnDowns, saveSignature, insertionSlot } from '../logic/gameLogic';
import type { ClockAnchor } from '../types';
import { computeTeamStats } from '../logic/teamStats';
import { loadJsPdf } from '../logic/pdf';
import { activeLivePenalty, canHaveLivePenalty, computeNextPlayState, DEFAULT_NEXT_PLAY_STATE, formatDownAndDistance, NextPlayState, isManualAdjustment, isAcceptedPenalty, isOffsettingPenalty, offenseYards } from '../logic/fieldPosition';
import { GAME_DATA, WEEKLY_OPPONENTS, WEEKS, WEEKLY_HOME_AWAY, WEEK_DATES, WEEKLY_RESULTS, DEFAULT_PLAYER_IMAGE, BLANK_WEEK_DATA, OFFENSE_DISPLAY_GROUPS, DEFENSE_DISPLAY_GROUPS, ST_DISPLAY_GROUPS, LEAGUE_STANDINGS } from '../constants';
import { calculateScoreAdjustments, getOrdinal, formatTime, parseGameTime, calculateDrives, deepCopy, getLastName, parseSimpleMarkdown, sanitizeIconSheet } from '../utils';
import { getFootballRule } from '../rules';
import { DEFAULT_OFFENSE_FORMATIONS, DEFAULT_DEFENSE_FORMATIONS, DEFAULT_SPECIAL_TEAMS_FORMATIONS } from '../defaultFormations';

const tabOrder: ActiveTab[] = ['overview', 'game', 'play-log', 'roster', 'formations', 'insights', 'leaderboards'];
type SyncState = 'idle' | 'syncing' | 'synced' | 'offline';

const DEFAULT_FIELD_LOGO = "./icons/SNAPS_H.svg";

const DEFAULT_CUSTOM_THEME: CustomTheme = {
  bgPrimary: '#111827',
  bgSecondary: '#1F2937',
  textPrimary: '#F9FAFB',
  textSecondary: '#9CA3AF',
  borderPrimary: '#4B5563',
  accentPrimary: '#3B82F6',
  accentSecondary: '#10B981',
  accentDefense: '#EF4444',
  accentSpecial: '#A855F7',
};

const getFormationsForType = (
    playType: PlayType,
    offense: FormationCollection,
    defense: FormationCollection,
    specialTeams: FormationCollection
): FormationCollection => {
    switch (playType) {
        case PlayType.Offense: return offense;
        case PlayType.Defense: return defense;
        case PlayType.SpecialTeams: return specialTeams;
        default: return {};
    }
};

const shouldClockRunAfterPlay = (playResult: PlayResult | string): boolean => {
    const rule = getFootballRule(playResult);
    return !rule.clockStops;
};

import type { TeamStats } from '../types';

type ImportedRosterPlayer = {
    jerseyNumber: number;
    name: string;
    position: string;
    status: PlayerStatus;
};

const GameStateContext = createContext<GameStateContextType | undefined>(undefined);

export const useGameState = (): GameStateContextType => {
    const context = useContext(GameStateContext);
    if (context === undefined) {
        throw new Error('useGameState must be used within a GameStateProvider');
    }
    return context;
};

const sortPlays = (a: Play, b: Play) => {
    if (a.quarter !== b.quarter) {
        return (a.quarter || 0) - (b.quarter || 0);
    }
    const timeA = parseGameTime(a.gameTime);
    const timeB = parseGameTime(b.gameTime);
    if (timeA !== timeB) {
        return timeB - timeA;
    }
    return (a.timestamp || 0) - (b.timestamp || 0); // Tie-breaker
};

// Identifies this browser tab as the owner of a running game clock (kept across reloads of the
// same tab). Only the tab that started the clock resumes or stops it. R2-01
const CLOCK_ID: string = (() => {
    const make = () => `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    try {
        const existing = sessionStorage.getItem('livesnaps.clockId');
        if (existing) return existing;
        const id = make();
        sessionStorage.setItem('livesnaps.clockId', id);
        return id;
    } catch {
        return make();
    }
})();
const anchorIsLive = (a: ClockAnchor | null | undefined) => !!a && a.since + a.value * 1000 > Date.now();

// readOnly: set for Gamecast viewers, who mount this provider with the COACH's uid.
// In read-only mode the provider only listens; it never writes to the coach's data
// (no migrations, no autosave, no local clock). (Wave 0 / SEC-04)
export const GameStateProvider: React.FC<{ children: ReactNode; user: any; initialShowWalkthrough: boolean; readOnly?: boolean }> = ({ children, user, initialShowWalkthrough, readOnly = false }) => {
    const [teamName, setTeamName] = useState('My Team');
    const [teamCity, setTeamCity] = useState('');
    const [coachName, setCoachName] = useState('');
    const [ageDivision, setAgeDivision] = useState<AgeDivision | null>(null);
    const [seasonWeeks, setSeasonWeeks] = useState<string[]>([]);
    const [opponentNames, setOpponentNames] = useState<Record<string, string>>({});
    const [opponentCities, setOpponentCities] = useState<Record<string, string>>({});
    const [homeAwayStatus, setHomeAwayStatus] = useState<Record<string, 'Home' | 'Away'>>({});
    const [weekDates, setWeekDates] = useState<Record<string, string>>({});
    const [weekResults, setWeekResults] = useState<Record<string, any>>({});
    const [selectedWeek, setSelectedWeek] = useState<string>('');

    const [players, setPlayers] = useState<Player[]>([]);
    const [playHistory, setPlayHistory] = useState<Play[]>([]);
    const [undoStack, setUndoStack] = useState<Play[][]>([]);
    const [redoStack, setRedoStack] = useState<Play[][]>([]);
    const [currentLineups, setCurrentLineups] = useState<Record<string, (string | null)[]>>({});
    
    // Combined (default + user) formations for UI display
    const [offenseFormations, setOffenseFormations] = useState<FormationCollection>(DEFAULT_OFFENSE_FORMATIONS);
    const [defenseFormations, setDefenseFormations] = useState<FormationCollection>(DEFAULT_DEFENSE_FORMATIONS);
    const [specialTeamsFormations, setSpecialTeamsFormations] = useState<FormationCollection>(DEFAULT_SPECIAL_TEAMS_FORMATIONS);

    // User-only formations for persistence
    const [userOffenseFormations, setUserOffenseFormations] = useState<FormationCollection>({});
    const [userDefenseFormations, setUserDefenseFormations] = useState<FormationCollection>({});
    const [userSpecialTeamsFormations, setUserSpecialTeamsFormations] = useState<FormationCollection>({});

    const [depthChart, setDepthChart] = useState<Record<string, string[]>>({});
    const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
    const [playbookTab, setPlaybookTab] = useState<SelectablePlayType>(PlayType.Offense);
    const [selectedFormationName, setSelectedFormationName] = useState('');
    const [animationClass, setAnimationClass] = useState('animate-fade-in');
    const activeTabIndexRef = useRef(tabOrder.indexOf('overview'));
    const [isCoinTossModalOpen, setIsCoinTossModalOpen] = useState(false);
    const [isFourthDownModalOpen, setIsFourthDownModalOpen] = useState(false);
    const [showWalkthrough, setShowWalkthrough] = useState(false);

    const handleCompleteWalkthrough = useCallback(async () => {
        setShowWalkthrough(false);
        if (user?.uid) {
            try {
                await markWalkthroughCompleted(user.uid);
            } catch (error) {
                console.error('Could not save walkthrough state:', error);
            }
        }
    }, [user]);
    const [isReportsModalOpen, setIsReportsModalOpen] = useState(false);
    const [isExportingPdf, setIsExportingPdf] = useState(false);
    const [isQuarterSummaryModalOpen, setIsQuarterSummaryModalOpen] = useState(false);
    const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
    const [quarterSummaryData, setQuarterSummaryData] = useState<QuarterSummaryData | null>(null);
    const [quarterPlaysForSummary, setQuarterPlaysForSummary] = useState<Play[]>([]);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [initialImportTab, setInitialImportTab] = useState<'season' | 'playbook'>('season');
    const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
    const [isAddEventModalOpen, setIsAddEventModalOpen] = useState(false);
    const [isAddPlayerModalOpen, setIsAddPlayerModalOpen] = useState(false);
    const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
    const [editingPlayIndex, setEditingPlayIndex] = useState<number | null>(null);
    const [editingFormation, setEditingFormation] = useState<{ playType: PlayType; name?: string; isCreating: boolean } | null>(null);
    const [editingEventWeek, setEditingEventWeek] = useState<string | null>(null);
    const [isPlayDetailsModalOpen, setIsPlayDetailsModalOpen] = useState(false);
    const tempPlayData = useRef<{ playType: PlayType; playerIds: Set<string>; formationName: string; lineup: (string | null)[]; formationPositions: FormationPosition[] } | null>(null);
    const [theme, setTheme] = useState<Theme>('dark');
    const [customTheme, setCustomTheme] = useState<CustomTheme>(DEFAULT_CUSTOM_THEME);
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
    const [isWeekLoading, setIsWeekLoading] = useState(true);
    const [fieldLogoUrl, setFieldLogoUrl] = useState(DEFAULT_FIELD_LOGO);
    const [isWeekSelectorModalOpen, setIsWeekSelectorModalOpen] = useState(false);
    const [navBarPosition, setNavBarPosition] = useState<NavBarPosition>('bottom');
    const [ourScore, setOurScore] = useState(0);
    const [opponentScore, setOpponentScore] = useState(0);
    const [currentQuarter, setCurrentQuarter] = useState(1);
    const [gameTime, setGameTime] = useState(10 * 60);
    const [isClockRunning, setIsClockRunning] = useState(false);
    const [homeTimeouts, setHomeTimeouts] = useState(3);
    const [awayTimeouts, setAwayTimeouts] = useState(3);
    const [possession, setPossession] = useState<'home' | 'away' | null>(null);
    const [coinToss, setCoinToss] = useState<{ winner: 'us' | 'them'; choice: 'receive' | 'defer' } | undefined>();
    const isInitialLoadRef = useRef(true);
    const [insertionIndex, setInsertionIndex] = useState<number | null>(null);
    const [scrollToPlayIndex, setScrollToPlayIndex] = useState<number | null>(null);
    const [syncState, setSyncState] = useState<SyncState>('idle');
    const saveTimeoutRef = useRef<number | null>(null);
    const [dbError, setDbError] = useState<string | null>(null);
    const syncStateRef = useRef(syncState);
    const lastSavedGameStateStr = useRef<string>('');
    // LOG-04: latest values for the autosave, which no longer re-runs on every clock tick.
    const gameTimeRef = useRef(gameTime);
    gameTimeRef.current = gameTime;
    const isClockRunningRef = useRef(isClockRunning);
    isClockRunningRef.current = isClockRunning;
    const selectedWeekRef = useRef(selectedWeek);
    selectedWeekRef.current = selectedWeek;
    const pendingSaveRef = useRef<{ week: string; state: Record<string, unknown>; signature: string } | null>(null);
    // LOG-11: the clock runs on real elapsed time from this anchor, not on counted ticks.
    const [clockAnchor, setClockAnchor] = useState<ClockAnchor | null>(null);
    const clockAnchorRef = useRef<ClockAnchor | null>(null);
    clockAnchorRef.current = clockAnchor;
    const lastTickValueRef = useRef<number | null>(null);
    const [loadSettledTick, setLoadSettledTick] = useState(0);
    const loadGuardTimerRef = useRef<number | null>(null);
    const adoptClockRef = useRef<ClockAnchor | null>(null);
    // A clock started on another coach device: kept running in what this device saves. R2-01
    const foreignClockRef = useRef<ClockAnchor | null>(null);
    const [foreignClock, setForeignClockState] = useState<ClockAnchor | null>(null);
    const setForeignClock = (anchor: ClockAnchor | null) => { foreignClockRef.current = anchor; setForeignClockState(anchor); };
    /** Clock fields to save: this device's clock, else another device's live clock, else stopped. */
    const clockFieldsFor = (running: boolean, anchor: ClockAnchor | null) => {
        if (running) return { isClockRunning: true, clockAnchor: anchor };
        const foreign = foreignClockRef.current;
        if (foreign && anchorIsLive(foreign)) return { isClockRunning: true, clockAnchor: foreign };
        return { isClockRunning: false, clockAnchor: null };
    };
    const weekHasOwnDepthChartRef = useRef(false);
    const expiredClockRef = useRef(false);
    const weekHasOwnRosterRef = useRef(false);
    const masterRosterRef = useRef<Player[]>([]);
    const globalDepthChartRef = useRef<Record<string, string[]>>({});
    const [aiSummary, setAiSummary] = useState<AiSummary | null>(null);
    const [isSigningOut, setIsSigningOut] = useState(false);
    const [isGeneratingDemo, setIsGeneratingDemo] = useState(false);
    const [isCheckingForUpdate, setIsCheckingForUpdate] = useState(false);
    const [isResettingFormations, setIsResettingFormations] = useState(false);
    const [customIconSheet, setCustomIconSheet] = useState<string | null>(null);
    const [defaultIconSheet, setDefaultIconSheet] = useState<string>('');
    
    useEffect(() => {
        fetch('./icons/icons.svg').then(res => res.text()).then(setDefaultIconSheet).catch(console.error);
    }, []);

    // LOG-02: a "one-time" migration used to clear every player's position here. It was keyed on
    // localStorage, so it re-ran on every new device/browser (and in viewers' browsers) and wiped
    // positions each time. Removed in Wave 1; positions are no longer touched on load.

    useEffect(() => {
        syncStateRef.current = syncState;
    }, [syncState]);

    const recalculateAllScores = useCallback((history: Play[]): Play[] => {
        let lastOurScore = 0;
        let lastOpponentScore = 0;
        
        // The history is assumed to be chronologically sorted before this function is called.
        return history.map(play => {
            const { ourScoreAdjustment, opponentScoreAdjustment } = calculateScoreAdjustments(play.playResult as PlayResult);
            const newOurScore = lastOurScore + ourScoreAdjustment + (play.manualOurScoreAdjustment || 0);
            const newOpponentScore = lastOpponentScore + opponentScoreAdjustment + (play.manualOpponentScoreAdjustment || 0);
            
            lastOurScore = newOurScore;
            lastOpponentScore = newOpponentScore;
    
            // Return a new object to ensure state updates are triggered
            return {
                ...play,
                ourScore: newOurScore,
                opponentScore: newOpponentScore,
            };
        });
    }, []);

    const homeStatus = homeAwayStatus[selectedWeek] || 'Home';

    const getFormationsKey = (playType: PlayType): 'offense' | 'defense' | 'specialTeams' | null => {
        if (playType === PlayType.Offense) return 'offense';
        if (playType === PlayType.Defense) return 'defense';
        if (playType === PlayType.SpecialTeams) return 'specialTeams';
        return null;
    };

    const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
        setToast({ message, type });
    }, []);

    // Load and save user settings (including global formations)
    useEffect(() => {
        if (!user?.uid) return;
        const unsubscribe = listenToUserSettings(user.uid, (settings) => {
            if (settings.roster) {
                masterRosterRef.current = settings.roster;
                if (!selectedWeek || seasonWeeks.length === 0) {
                    setPlayers(settings.roster.map((p: Player) => ({ ...p, imageUrl: p.imageUrl || DEFAULT_PLAYER_IMAGE })));
                }
            }
            setTheme(settings.theme || 'dark');
            setNavBarPosition(settings.navBarPosition || 'bottom');
            setFieldLogoUrl(settings.fieldLogoUrl || DEFAULT_FIELD_LOGO);
            setTeamName(settings.teamName || 'My Team');
            setTeamCity(settings.teamCity || '');
            setCoachName(settings.coachName || '');
            setAgeDivision(settings.ageDivision || null);
            setCustomTheme(settings.customTheme || DEFAULT_CUSTOM_THEME);
            setCustomIconSheet(settings.customIconSheet || null);
            
            if (settings.depthChart) {
                globalDepthChartRef.current = settings.depthChart;
                // Only weeks without their own chart follow the team chart; every profile write used
                // to replace the open week's own chart. W2-R-13 / LOG-19
                if (!weekHasOwnDepthChartRef.current) setDepthChart(settings.depthChart);
            }

            const userFormations = settings.formations || {};
            const userOffense = userFormations.offense || {};
            const userDefense = userFormations.defense || {};
            const userSpecial = userFormations.specialTeams || {};

            setUserOffenseFormations(userOffense);
            setUserDefenseFormations(userDefense);
            setUserSpecialTeamsFormations(userSpecial);
            
            const mergeAndFilter = (defaults: FormationCollection, customs: FormationCollection | { [key: string]: Formation | null }) => {
                const merged = Object.assign({}, defaults, customs);
                const final: FormationCollection = {};
                for (const key in merged) {
                    if (Object.prototype.hasOwnProperty.call(merged, key) && merged[key] !== null) {
                        final[key] = merged[key] as Formation;
                    }
                }
                return final;
            };
            
            setOffenseFormations(mergeAndFilter(DEFAULT_OFFENSE_FORMATIONS, userOffense));
            setDefenseFormations(mergeAndFilter(DEFAULT_DEFENSE_FORMATIONS, userDefense));
            setSpecialTeamsFormations(mergeAndFilter(DEFAULT_SPECIAL_TEAMS_FORMATIONS, userSpecial));

            if (settings.schedule) {
                const scheduleWeeksRaw = settings.schedule.weeks || [];
                const weekDatesData = settings.schedule.dates || {};
                
                // Sort weeks by date to ensure chronological order
                const sortedWeeks = [...scheduleWeeksRaw].sort((a, b) => {
                    const dateA = new Date(weekDatesData[a] || 0).getTime();
                    const dateB = new Date(weekDatesData[b] || 0).getTime();
                    return dateA - dateB;
                });
                
                setSeasonWeeks(sortedWeeks);
                setOpponentNames(settings.schedule.opponents || {});
                setOpponentCities(settings.schedule.cities || {});
                setHomeAwayStatus(settings.schedule.homeAway || {});
                setWeekDates(weekDatesData);
                setWeekResults(settings.schedule.results || {});

                if (selectedWeek === '' && sortedWeeks.length > 0) {
                   const today = new Date();
                   today.setHours(0, 0, 0, 0);
                   const upcomingGame = sortedWeeks.find((week: string) => {
                       const gameDateStr = weekDatesData?.[week];
                       if (!gameDateStr) return false;
                       const gameDate = new Date(gameDateStr + 'T00:00:00');
                       return gameDate >= today;
                   });
                   
                   if (upcomingGame) {
                       setSelectedWeek(upcomingGame);
                   } else {
                       setSelectedWeek(sortedWeeks[sortedWeeks.length - 1]);
                   }
                } else if (sortedWeeks.length === 0) {
                    setSelectedWeek('');
                }
            } else {
                setSeasonWeeks(WEEKS);
                setOpponentNames(WEEKLY_OPPONENTS);
                setOpponentCities({});
                setHomeAwayStatus(WEEKLY_HOME_AWAY);
                setWeekDates(WEEK_DATES);
                setWeekResults(WEEKLY_RESULTS);
                if (selectedWeek === '') {
                    setSelectedWeek('WK1');
                }
            }
        });
        return () => unsubscribe();
    }, [user, selectedWeek]);

    const handleThemeChange = async (newTheme: Theme) => {
        setSyncState('syncing');
        setTheme(newTheme);
        try {
            await saveUserSettingsToFirebase(user.uid, { theme: newTheme });
            setSyncState('synced');
            const themeNames: Record<string, string> = { gameday: 'Game Day', dark: 'Classic Dark', light: 'Daylight', 'material-you': 'Material You', custom: 'Custom' };
            showToast(`Theme updated to ${themeNames[newTheme] || newTheme}.`, 'info');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save theme.', 'error');
        }
    };
    
    useEffect(() => {
        document.documentElement.removeAttribute('style');

        if (theme === 'custom' && customTheme) {
            document.documentElement.setAttribute('data-theme', 'dark'); // Base for fallbacks
            
            document.documentElement.style.setProperty('--bg-primary', customTheme.bgPrimary);
            document.documentElement.style.setProperty('--bg-secondary', customTheme.bgSecondary);
            document.documentElement.style.setProperty('--text-primary', customTheme.textPrimary);
            document.documentElement.style.setProperty('--text-secondary', customTheme.textSecondary);
            document.documentElement.style.setProperty('--border-primary', customTheme.borderPrimary);
            document.documentElement.style.setProperty('--accent-primary', customTheme.accentPrimary);
            document.documentElement.style.setProperty('--accent-secondary', customTheme.accentSecondary);
            document.documentElement.style.setProperty('--accent-defense', customTheme.accentDefense);
            document.documentElement.style.setProperty('--accent-special', customTheme.accentSpecial);
            
            // Derived colors
            document.documentElement.style.setProperty('--accent-button-primary', customTheme.accentPrimary);
        } else {
            document.documentElement.setAttribute('data-theme', theme);
        }
    }, [theme, customTheme]);
    
    const handleCustomThemeChange = async (newCustomTheme: CustomTheme) => {
        setSyncState('syncing');
        setCustomTheme(newCustomTheme);
        try {
            await saveUserSettingsToFirebase(user.uid, { customTheme: newCustomTheme });
            setSyncState('synced');
            showToast('Custom theme saved.', 'success');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save custom theme.', 'error');
        }
    };
    
    const handleNavBarPositionChange = async (position: NavBarPosition) => {
        setSyncState('syncing');
        setNavBarPosition(position);
        try {
            await saveUserSettingsToFirebase(user.uid, { navBarPosition: position });
            setSyncState('synced');
            showToast(`Navigation bar moved to ${position}.`, 'info');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save nav position.', 'error');
        }
    };

    const handleSaveFieldLogo = async (newUrl: string) => {
        setSyncState('syncing');
        const urlToSave = newUrl || '';
        setFieldLogoUrl(urlToSave || DEFAULT_FIELD_LOGO);
        try {
            await saveUserSettingsToFirebase(user.uid, { fieldLogoUrl: urlToSave });
            setSyncState('synced');
            showToast('Field logo updated.', 'success');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save logo.', 'error');
        }
    };

    const handleSaveCustomIconSheet = async (svgString: string) => {
        // Settings calls this on every save: an empty or unchanged sheet is not a change. W3-R-04
        if (!svgString.trim() || svgString === (customIconSheet || defaultIconSheet)) return;
        // Stored sanitized (SVG only, no scripts or handlers). SEC-06
        const cleanSheet = sanitizeIconSheet(svgString);
        if (!cleanSheet) {
            showToast('That file is not a valid SVG icon sheet.', 'error');
            return;
        }
        setSyncState('syncing');
        const sheetToSave = svgString.trim() === defaultIconSheet.trim() ? null : cleanSheet;
        // Optimistically update local state
        setCustomIconSheet(sheetToSave);
        try {
            await saveUserSettingsToFirebase(user.uid, { customIconSheet: sheetToSave });
            setSyncState('synced');
            showToast('Custom icon set saved successfully.', 'success');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save custom icon set.', 'error');
            // Revert on error if needed, though listener might handle it
        }
    };

    const handleTeamInfoChange = async (newName: string, newCity: string, newCoachName: string) => {
        const trimmedName = newName.trim();
        const trimmedCity = newCity.trim();
        const trimmedCoachName = newCoachName.trim();
        if (!trimmedName) {
            showToast('Team name cannot be empty.', 'error');
            return;
        }
        setSyncState('syncing');
        setTeamName(trimmedName);
        setTeamCity(trimmedCity);
        setCoachName(trimmedCoachName);
        try {
            await saveUserSettingsToFirebase(user.uid, { teamName: trimmedName, teamCity: trimmedCity, coachName: trimmedCoachName });
            setSyncState('synced');
            showToast('Team info updated.', 'success');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save team info.', 'error');
        }
    };

    const handleAgeDivisionChange = async (division: AgeDivision) => {
        setSyncState('syncing');
        setAgeDivision(division);
        try {
            await saveUserSettingsToFirebase(user.uid, { ageDivision: division });
            setSyncState('synced');
            showToast(`Age division updated to ${division}.`, 'info');
        } catch (error) {
            setSyncState('offline');
            showToast('Failed to save age division.', 'error');
        }
    };

    const mainPaddingClass = useMemo(() => {
        const isVertical = navBarPosition === 'left' || navBarPosition === 'right';
        if (isVertical) {
            return `${navBarPosition === 'left' ? 'md:pl-24' : 'md:pr-24'} pb-28 md:pb-0`;
        }
        return `${navBarPosition === 'top' ? 'pt-28' : 'pb-28'}`;
    }, [navBarPosition]);


    const resetToDefault = useCallback((week: string) => {
        setPlayers(masterRosterRef.current ? masterRosterRef.current.map(p => ({ ...p, imageUrl: p.imageUrl || DEFAULT_PLAYER_IMAGE })) : []);
        setPlayHistory([]);
        setUndoStack([]);
        setRedoStack([]);
        setCurrentLineups({});
        setOurScore(0);
        setOpponentScore(0);
        setCurrentQuarter(1);
        setGameTime(10 * 60);
        setIsClockRunning(false);
        setHomeTimeouts(3);
        setAwayTimeouts(3);
        setPossession(null);
        setCoinToss(undefined);
        setDepthChart(globalDepthChartRef.current || {});
        weekHasOwnDepthChartRef.current = false; // R2-06
        weekHasOwnRosterRef.current = false;
    }, []);

    const calculatePossessionAfterPlay = useCallback((play: Play): 'home' | 'away' | null => {
        const currentHomeStatus = homeAwayStatus[selectedWeek] || 'Home';
        const ourTeam = currentHomeStatus === 'Home' ? 'home' : 'away';
        const opponentTeam = currentHomeStatus === 'Home' ? 'away' : 'home';
        
        // Determine who had possession DURING the play
        let possessionDuringPlay: 'home' | 'away';
        if (play.type === PlayType.Defense) {
            possessionDuringPlay = opponentTeam;
        } else if (play.type === PlayType.Offense) {
            possessionDuringPlay = ourTeam;
        } else {
            // Special Teams - who is kicking?
            // If we are receiving or blocking, the opponent has the ball.
            const isOpponentKicking = [
                PlayResult.KickReturn, PlayResult.KickReturnOutOfBounds, PlayResult.KickReturnTD,
                PlayResult.PuntReturn, PlayResult.PuntReturnOutOfBounds, PlayResult.PuntReturnTD,
                PlayResult.PuntFairCatch, PlayResult.MuffedPuntLost,
                PlayResult.OpponentPAT1ptGood, PlayResult.OpponentPAT2ptGood, PlayResult.OpponentPATFailed,
                PlayResult.OpponentScored, PlayResult.OpponentTouchdownRun, PlayResult.OpponentTouchdownPass,
                PlayResult.PAT_2pt_Return_Opponent, PlayResult.KickoffReturnTD_Opponent,
                PlayResult.InterceptionReturnTD_Opponent, PlayResult.FumbleReturnTD_Opponent
            ].includes(play.playResult as PlayResult);
            
            possessionDuringPlay = isOpponentKicking ? opponentTeam : ourTeam;
        }

        const rule = getFootballRule(play.playResult || '');

        if (rule.nextSituation === 'keep') {
            return possessionDuringPlay;
        } else if (rule.nextSituation === 'kickoff' || rule.nextSituation === 'pat') {
            return ourTeam; // We scored, we retain for PAT/Kickoff
        } else if (rule.nextSituation === 'defend_pat' || rule.nextSituation === 'receive_kickoff') {
            return opponentTeam; // They scored, they retain for PAT/Kickoff
        } else if (rule.nextSituation.startsWith('offense_')) {
            return ourTeam;
        } else if (rule.nextSituation.startsWith('defense_') || rule.nextSituation === 'turnover_on_downs') {
            return opponentTeam;
        }
        
        return possessionDuringPlay;
    }, [homeAwayStatus, selectedWeek]);
    
    const updatePlaybookTabAfterStateChange = useCallback((newPlayHistory: Play[], newPossession: 'home' | 'away' | null) => {
        if (newPlayHistory.length === 0) {
            setPlaybookTab(PlayType.Offense);
            return;
        }
    
        const currentHomeStatus = homeAwayStatus[selectedWeek] || 'Home';
        const ourTeam = currentHomeStatus === 'Home' ? 'home' : 'away';

        const lastPlay = newPlayHistory[newPlayHistory.length - 1];
        const result = lastPlay.playResult;
        const playType = lastPlay.type;
    
        const rule = getFootballRule(result || '');
        
        // Use the rule table to determine the next playbook tab. A penalty replays the snap, so the
        // playbook stays on the side that just played (it always jumped to Offense). LOG-25
        const isPenaltyResult = result === PlayResult.PenaltyAccepted || result === PlayResult.PenaltyDeclined || result === PlayResult.PenaltyOffsetting;
        const nextTab = isPenaltyResult ? playType : rule.nextTab;
        setPlaybookTab(nextTab);
        if (isPenaltyResult) return; // keep the current formation for the replayed snap
        
        // Auto-select Formations based on the determined tab
        if (!isPenaltyResult && rule.nextTab === PlayType.SpecialTeams) {
            if (rule.nextSituation === 'defend_pat') {
                const fgBlockFormation = Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('block') || name.toLowerCase().includes('defensive p.a.t'));
                if (fgBlockFormation) setSelectedFormationName(fgBlockFormation);
                showToast('Opponent TD. Switching to PAT/Field Goal Block.', 'info');
            } else if (rule.nextSituation === 'pat') {
                const patFormation = Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('p.a.t') || name.toLowerCase().includes('field goal'));
                if (patFormation) setSelectedFormationName(patFormation);
                showToast('Touchdown! Switching to Special Teams for the PAT.', 'success');
            } else if (rule.nextSituation === 'kickoff') {
                const kickoffFormation = Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('kickoff') && !name.toLowerCase().includes('return'));
                if (kickoffFormation) setSelectedFormationName(kickoffFormation);
                showToast(result === PlayResult.OffensiveSafety ? 'Safety. We free-kick from our 20. Switching to Special Teams.' : 'Switching to Special Teams for the kickoff.', 'info');
            } else if (rule.nextSituation === 'receive_kickoff') {
                const kickoffReturnFormation = Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('kickoff return'));
                if (kickoffReturnFormation) setSelectedFormationName(kickoffReturnFormation);
                showToast(result === PlayResult.DefensiveSafety ? 'Safety! They free-kick to us. Switching to Special Teams for the return.' : 'Opponent kick is away! Switching to Special Teams for the kickoff return.', 'info');
            }
        } else if (rule.nextTab === PlayType.Defense) {
            if (rule.nextSituation === 'defend_pat') {
                const defendPatFormation = Object.keys(defenseFormations).find(name => name.toLowerCase().includes('defend') || name.toLowerCase().includes('pat') || name.toLowerCase().includes('block'))
                    || Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('block') || name.toLowerCase().includes('p.a.t'));
                if (defendPatFormation) {
                    setSelectedFormationName(defendPatFormation);
                } else if (Object.keys(defenseFormations).length > 0) {
                    setSelectedFormationName(Object.keys(defenseFormations)[0]);
                }
                showToast('Opponent Touchdown! Switching to Defense for Defending PAT.', 'info');
            } else if (newPossession !== ourTeam || rule.nextSituation.startsWith('defense_') || rule.nextSituation === 'turnover_on_downs') {
                const baseDefense = Object.keys(defenseFormations).find(name => name.includes('4-3') || name.includes('3-4'));
                if (baseDefense) {
                    setSelectedFormationName(baseDefense);
                } else if (Object.keys(defenseFormations).length > 0) {
                    setSelectedFormationName(Object.keys(defenseFormations)[0]);
                }
                if (rule.nextSituation === 'turnover_on_downs') {
                    showToast('Turnover on downs! Switching to Defense.', 'warning');
                } else {
                    showToast('Switching to Defense.', 'info');
                }
            }
        } else if (rule.nextTab === PlayType.Offense) {
             if (rule.nextSituation === 'offense_1st_10_spot' && playType === PlayType.Defense) {
                 showToast('Takeaway! Switching to Offense.', 'success');
             } else if (playType === PlayType.SpecialTeams) {
                 showToast('Special Teams play complete. Switching to Offense.', 'info');
             }
        }
    }, [homeAwayStatus, selectedWeek, showToast, calculatePossessionAfterPlay, defenseFormations, specialTeamsFormations]);

    useEffect(() => {
        if (!user?.uid) return;

        if (!selectedWeek) {
            if (seasonWeeks.length === 0) {
                resetToDefault('');
                setIsWeekLoading(false);
                setSyncState('idle');
            }
            return;
        }
    
        isInitialLoadRef.current = true;
        setIsWeekLoading(true);
        setSyncState('syncing');
    
        const unsubscribe = listenToGameState(user.uid, selectedWeek, ({ data, error, source }) => {
            setAiSummary(null); // Clear AI summary on any data change
            
            // If we are currently saving metadata, ignore incoming WEEK metadata updates to prevent them from rewriting local state.
            // However, we MUST accept play updates (or initial updates) to ensure added plays remain visible!
            if (syncStateRef.current === 'syncing' && !isInitialLoadRef.current && source === 'week') {
                return;
            }

            if (error && error.code === 'not-found') {
                setDbError(`**Firestore Database Not Found!**...`);
                setIsWeekLoading(false);
                setSyncState('offline');
                return;
            }

            if (error) { showToast(`Syncing issue: ${error.message}`, 'error'); }
            setDbError(null);
    
            if (!data && !error) {
                showToast(`Error loading data for ${selectedWeek}.`, 'error');
                setIsWeekLoading(false);
                setSyncState('offline');
                return;
            }
    
            const isFullGameState = data && 'playHistory' in data;
            const sanitizePlayers = (playerList: Player[] | undefined) => (playerList || []).map(p => ({ ...p, imageUrl: p.imageUrl || DEFAULT_PLAYER_IMAGE }));

            if (isFullGameState) {
                const savedState = data as StoredGameState;
                
                // If this is an init or week update, we update the metadata.
                const shouldUpdateMetadata = isInitialLoadRef.current || source === 'week' || source === 'init';
                
                if (shouldUpdateMetadata) {
                    const playersData = (!savedState.players || savedState.players.length === 0) ? masterRosterRef.current : savedState.players;
                    // Initialize the last stringified state so we don't immediately push it back to the server
                    const isInitial = isInitialLoadRef.current || source === 'init';
                    // The local clock is the authority while it runs; the running flag is never taken from the server.
                    const clockRunningAfterLoad = isInitial ? false : isClockRunningRef.current;
                    // On a fresh load the stored "running" flag is compared as stored, so a flag left
                    // true by a closed tablet is saved back as stopped (viewers would tick forever). W1-R-07
                    // W2-R-07: a clock that is still running (another device, or this one before a reload)
                    // is picked up, not stopped. Only an expired one is cleared.
                    // R2-01: only the tab that started the clock resumes it. Another coach device leaves it
                    // running (and keeps it running in what it saves) but does not run or stop it.
                    const storedAnchor = savedState.clockAnchor || null;
                    const storedClockLive = !!savedState.isClockRunning && anchorIsLive(storedAnchor);
                    const storedIsOwn = storedClockLive && storedAnchor!.by === CLOCK_ID;
                    adoptClockRef.current = isInitial && !readOnly && storedIsOwn ? storedAnchor : null;
                    if (!readOnly && (isInitial || storedAnchor?.by !== CLOCK_ID)) {
                        setForeignClock(storedClockLive && !storedIsOwn ? storedAnchor : null);
                    }
                    // A stored running clock that has already run out: the quarter is over. R2-05
                    expiredClockRef.current = isInitial && !readOnly && !!savedState.isClockRunning && !!storedAnchor && !storedClockLive;
                    const localClock = isInitial
                        ? { isClockRunning: !!savedState.isClockRunning, clockAnchor: storedAnchor }
                        : clockFieldsFor(clockRunningAfterLoad, clockAnchorRef.current);
                    // Compare against the depth chart the screen will actually use (the team chart when
                    // the week has none), so opening a week doesn't copy the team chart into it. W2-R-07
                    const savedDepth = savedState.depthChart || {};
                    const effectiveDepth = Object.keys(savedDepth).length > 0 ? savedDepth : (globalDepthChartRef.current || {});
                    lastSavedGameStateStr.current = saveSignature({
                        players: sanitizePlayers(playersData),
                        currentLineups: savedState.currentLineups || {},
                        opponentName: savedState.opponentName || opponentNames[selectedWeek],
                        ourScore: savedState.ourScore || 0,
                        opponentScore: savedState.opponentScore || 0,
                        currentQuarter: savedState.currentQuarter || 1,
                        gameTime: clockRunningAfterLoad ? gameTimeRef.current : (savedState.gameTime || 600),
                        isClockRunning: localClock.isClockRunning,
                        clockAnchor: localClock.clockAnchor,
                        homeTimeouts: savedState.homeTimeouts ?? 3,
                        awayTimeouts: savedState.awayTimeouts ?? 3,
                        possession: savedState.possession || null,
                        depthChart: effectiveDepth,
                        coinToss: savedState.coinToss
                    }, localClock.isClockRunning);
                }

                if (shouldUpdateMetadata) {
                    const playersData = (!savedState.players || savedState.players.length === 0) ? masterRosterRef.current : savedState.players;
                    weekHasOwnRosterRef.current = !!savedState.players && savedState.players.length > 0;
                    setPlayers(sanitizePlayers(playersData));
                    setCurrentLineups(savedState.currentLineups || {});
                    const newDepth = savedState.depthChart || {};
                    weekHasOwnDepthChartRef.current = Object.keys(newDepth).length > 0;
                    setDepthChart(weekHasOwnDepthChartRef.current ? newDepth : globalDepthChartRef.current);
                    if (savedState.opponentName) { setOpponentNames(prev => ({ ...prev, [selectedWeek]: savedState.opponentName! })); }
                    setCurrentQuarter(savedState.currentQuarter || 1);
                    const isInitialLoad = isInitialLoadRef.current || source === 'init';
                    if (readOnly) {
                        // Gamecast: follow the coach's clock, ticking locally from its anchor. W0-R-12
                        const running = !!savedState.isClockRunning && !!savedState.clockAnchor;
                        setClockAnchor(running ? savedState.clockAnchor! : null);
                        setIsClockRunning(running);
                        setGameTime(savedState.gameTime || 600);
                    } else {
                        if (isInitialLoad || !isClockRunningRef.current) {
                            setGameTime(savedState.gameTime || 600);
                        }
                        if (isInitialLoad) {
                            const adopt = adoptClockRef.current;
                            if (adopt) {
                                lastTickValueRef.current = savedState.gameTime || 600;
                                setClockAnchor(adopt);
                                setIsClockRunning(true);
                            } else {
                                setIsClockRunning(false);
                                setClockAnchor(null);
                                if (expiredClockRef.current) setGameTime(0); // R2-05
                            }
                        }
                    }
                    setHomeTimeouts(savedState.homeTimeouts ?? 3);
                    setAwayTimeouts(savedState.awayTimeouts ?? 3);
                    setPossession(savedState.possession || null);
                    setCoinToss(savedState.coinToss);
                }

                const historyWithSets = (savedState.playHistory || []).map((p: SerializablePlay) => ({ ...p, playerIds: new Set(p.playerIds) }));
                historyWithSets.sort(sortPlays);
                const recalculatedHistory = recalculateAllScores(historyWithSets);
                setPlayHistory(recalculatedHistory);
                
                // Set score from the single source of truth: the play history.
                const lastPlay = recalculatedHistory.length > 0 ? recalculatedHistory[recalculatedHistory.length - 1] : null;
                if (lastPlay) {
                    setOurScore(lastPlay.ourScore || 0);
                    setOpponentScore(lastPlay.opponentScore || 0);
                } else if (shouldUpdateMetadata) {
                    // No plays, so score must be what's in the main doc (could be a manual override)
                    setOurScore(savedState.ourScore || 0);
                    setOpponentScore(savedState.opponentScore || 0);
                }
            } else if (data) {
                const weekData = data as StoredGameState; // Cast to access potential score properties
                
                const shouldUpdateMetadata = isInitialLoadRef.current || source === 'week' || source === 'init';
                if (shouldUpdateMetadata) {
                    const playersData = (!weekData.players || weekData.players.length === 0) ? masterRosterRef.current : weekData.players;
                    weekHasOwnRosterRef.current = !!weekData.players && weekData.players.length > 0; // R3-02
                    setPlayers(sanitizePlayers(playersData));
                    setCurrentLineups({});
                    const newDepth = weekData.depthChart || {};
                    weekHasOwnDepthChartRef.current = Object.keys(newDepth).length > 0; // R2-06
                    setDepthChart(weekHasOwnDepthChartRef.current ? newDepth : globalDepthChartRef.current);
                
                    // Respect score from main document if it exists, even with no plays
                    setOurScore(weekData.ourScore || 0);
                    setOpponentScore(weekData.opponentScore || 0);

                    setCurrentQuarter(1);
                    setGameTime(600);
                    setIsClockRunning(false);
                    setHomeTimeouts(3);
                    setAwayTimeouts(3);
                    setPossession(null);
                    setCoinToss(undefined);
                }
                setPlayHistory([]);
            } else {
                resetToDefault(selectedWeek);
            }
    
            // LOG-20: the first snapshot of this week ('init') always ends loading. A timer left over
            // from the previous week could clear the flag early and leave this week stuck on "loading".
            if (isInitialLoadRef.current || source === 'init') {
                setIsWeekLoading(false);
                setSyncState('synced');
                // When the load guard clears, let the autosave compare once (e.g. a stale running flag). W1-R-07
                if (loadGuardTimerRef.current) clearTimeout(loadGuardTimerRef.current);
                loadGuardTimerRef.current = window.setTimeout(() => { isInitialLoadRef.current = false; setLoadSettledTick(t => t + 1); }, 500);
            } else {
                setSyncState('synced');
            }
        }, { allowMigration: !readOnly });
    
        return () => {
            unsubscribe();
            if (loadGuardTimerRef.current) { clearTimeout(loadGuardTimerRef.current); loadGuardTimerRef.current = null; }
        };
    }, [user, selectedWeek, seasonWeeks.length, resetToDefault, showToast, recalculateAllScores, readOnly]);

    // Debounced save of metadata to Firestore
    /** Drop the queued save without writing it. */
    const cancelPendingSave = useCallback((week?: string) => {
        if (week !== undefined && pendingSaveRef.current?.week !== week) return;
        pendingSaveRef.current = null;
        if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
    }, []);

    const runPendingSave = useCallback(async () => {
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
        if (!pending || !user?.uid || readOnly) return;
        // Write the game time as it is now, not as it was when the change was scheduled.
        const state = pending.week === selectedWeekRef.current
            ? { ...pending.state, gameTime: gameTimeRef.current, ...clockFieldsFor(isClockRunningRef.current, clockAnchorRef.current) }
            : pending.state;
        try {
            await saveGameStateToFirebase(user.uid, pending.week, state);
            if (pending.week === selectedWeekRef.current) {
                lastSavedGameStateStr.current = pending.signature;
            }
            // A newer change may have been queued while this one was saving. W1-R-09
            if (pendingSaveRef.current === null) setSyncState('synced');
        } catch (error) {
            console.error("Firebase save error:", error);
            setSyncState('offline');
            showToast("Failed to save changes. Check connection.", 'error');
        }
    }, [user, readOnly, showToast]);

    /** Save any pending change right away (week switch, sign-out, app hidden). LOG-04 */
    const flushPendingSave = useCallback(() => {
        if (pendingSaveRef.current) {
            void runPendingSave();
        }
    }, [runPendingSave]);

    // While the clock runs, per-second ticks are not a "change" (see saveSignature);
    // any other change still saves 3.5 s later with the current game time. LOG-04
    // While any clock runs (this device's or another coach device's), ticks are not a change.
    const gameTimeForSave = (isClockRunning || !!foreignClock) ? null : gameTime;

    useEffect(() => {
        if (readOnly || isInitialLoadRef.current || isWeekLoading || !user?.uid || !selectedWeek) return;

        const gameState = {
            players: players,
            currentLineups,
            opponentName: opponentNames[selectedWeek],
            ourScore,
            opponentScore,
            currentQuarter,
            gameTime: gameTimeRef.current,
            ...clockFieldsFor(isClockRunning, clockAnchor),
            homeTimeouts,
            awayTimeouts,
            possession,
            depthChart,
            coinToss,
        };

        const signature = saveSignature(gameState, gameState.isClockRunning);
        if (signature === lastSavedGameStateStr.current) {
            // Nothing to save (or a change was undone before it was saved): drop any queued save,
            // so a later flush can't write the undone value. W1-R-01
            cancelPendingSave();
            if (syncStateRef.current === 'syncing') setSyncState('synced');
            return;
        }

        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        pendingSaveRef.current = { week: selectedWeek, state: gameState, signature };

        setSyncState('syncing');
        saveTimeoutRef.current = window.setTimeout(() => { void runPendingSave(); }, 3500);

        return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
    }, [players, currentLineups, opponentNames, selectedWeek, ourScore, opponentScore, currentQuarter, gameTimeForSave, isClockRunning, clockAnchor, homeTimeouts, awayTimeouts, possession, coinToss, depthChart, isWeekLoading, user, readOnly, runPendingSave, cancelPendingSave, loadSettledTick]);

    // Save pending changes if the coach switches apps, locks the tablet or closes the tab. LOG-04
    useEffect(() => {
        if (readOnly) return;
        const onHide = () => {
            if (document.visibilityState === 'hidden') flushPendingSave();
        };
        const onPageHide = () => flushPendingSave();
        document.addEventListener('visibilitychange', onHide);
        window.addEventListener('pagehide', onPageHide);
        return () => {
            document.removeEventListener('visibilitychange', onHide);
            window.removeEventListener('pagehide', onPageHide);
        };
    }, [readOnly, flushPendingSave]);
    
    const handleWeekChange = useCallback((week: string) => {
        if (week !== selectedWeek) flushPendingSave(); // LOG-04: don't drop edits made just before switching
        // If the user selects a new week from the calendar, check if the game has started.
        // If not, prompt for the coin toss. This is the only place this modal should be triggered automatically.
        if (!readOnly && week !== selectedWeek && user?.uid) {
            // First, check if a result for this week already exists. If so, game is finished.
            if (weekResults[week]) {
                // Do nothing, game is over.
            } else {
                // Game is not finished, now check if it has started.
                const weekDocRef = db.collection('users').doc(user.uid).collection('weeks').doc(week);
                
                // We need to check two things: the coinToss field on the main doc, and if the 'plays' subcollection is empty.
                Promise.all([
                    weekDocRef.get(),
                    weekDocRef.collection('plays').limit(1).get()
                ]).then(([weekDoc, playsSnapshot]) => {
                    const weekData = weekDoc.data() || {};
                    const hasPlays = !playsSnapshot.empty;
                    const gameHasStarted = hasPlays || !!weekData.coinToss;

                    if (!gameHasStarted) {
                        setIsCoinTossModalOpen(true);
                    }
                }).catch(error => {
                    console.error("Error checking if game has started:", error);
                    // Fail gracefully, don't show the modal.
                });
            }
        }
        
        // Always set the selected week to trigger data loading.
        lastSavedGameStateStr.current = '';
        setSelectedWeek(week);
    }, [selectedWeek, user, weekResults, setIsCoinTossModalOpen, readOnly, flushPendingSave]);

    // LOG-01: undo/redo history belongs to one week. Clear it whenever the week changes,
    // so Undo can never delete a play from a different game.
    useEffect(() => {
        setUndoStack([]);
        setRedoStack([]);
    }, [selectedWeek]);

    const handleResetWeek = useCallback(async () => {
        if (window.confirm('Are you sure you want to reset all game data for this week? This clears the play log, scores, and resets all player stats for this week only. Your roster and formations will not be deleted.')) {
            cancelPendingSave(); // the reset below replaces any queued save (W1-R-01)
            setSyncState('syncing');
            try {
                const resetPlayers = players.map(player => Object.assign({}, player, { offensePlayCount: 0, defensePlayCount: 0, specialTeamsPlayCount: 0, timeOnField: 0 }));
                const resetState = {
                    players: resetPlayers,
                    currentLineups: {},
                    ourScore: 0,
                    opponentScore: 0,
                    currentQuarter: 1,
                    gameTime: 600,
                    isClockRunning: false,
                    homeTimeouts: 3,
                    awayTimeouts: 3,
                    possession: null,
                    depthChart: firestore.FieldValue.delete(),
                    coinToss: firestore.FieldValue.delete(),
                };
                await saveGameStateToFirebase(user.uid, selectedWeek, resetState);
                await resetPlaysForWeek(user.uid, selectedWeek);

                // A reset game has no result: remove it so the season record doesn't keep it. W2-R-04
                if (weekResults[selectedWeek]) {
                    await clearWeekResult(user.uid, selectedWeek);
                    setWeekResults(prev => { const next = { ...prev }; delete next[selectedWeek]; return next; });
                }

                // LOG-16: reset the screen too (the quarter, clock, timeouts and lineups used to stay and be re-saved).
                setOurScore(0);
                setOpponentScore(0);
                setPlayers(resetPlayers);
                setCurrentLineups({});
                setCurrentQuarter(1);
                setIsClockRunning(false);
                setClockAnchor(null);
                setGameTime(600);
                setHomeTimeouts(3);
                setAwayTimeouts(3);
                setPossession(null);
                setCoinToss(undefined);
                setDepthChart(globalDepthChartRef.current || {});
                weekHasOwnDepthChartRef.current = false; // the reset deleted the week's chart (R2-06)
                setUndoStack([]);
                setRedoStack([]);

                setSyncState('synced');
                showToast(`Game data for ${selectedWeek} has been reset.`, 'info');
            } catch (err) {
                console.error("Reset week error:", err);
                setSyncState('offline');
                showToast("Failed to reset week.", 'error');
            }
        }
    }, [selectedWeek, showToast, user, players, cancelPendingSave, weekResults]);

    const handleFourthDownDecision = useCallback((decision: 'go' | 'punt' | 'fg') => {
        setIsFourthDownModalOpen(false);
        if (decision === 'go') {
            setPlaybookTab(PlayType.Offense);
        } else if (decision === 'punt') {
            setPlaybookTab(PlayType.SpecialTeams);
            const puntFormation = Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('punt'));
            if (puntFormation) {
                setSelectedFormationName(puntFormation);
            }
        } else if (decision === 'fg') {
            setPlaybookTab(PlayType.SpecialTeams);
            const fgFormation = Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('field goal'));
            if (fgFormation) {
                setSelectedFormationName(fgFormation);
            }
        }
    }, [specialTeamsFormations]);

    const handleStartGameFromCoinToss = useCallback(async (winner: 'us' | 'them', choice: 'receive' | 'defer') => {
        const toss = { winner, choice };
        setCoinToss(toss);
        setIsCoinTossModalOpen(false);
        
        const currentHomeStatus = homeAwayStatus[selectedWeek] || 'Home';
        const ourTeam = currentHomeStatus === 'Home' ? 'home' : 'away';
        const opponentTeam = currentHomeStatus === 'Home' ? 'away' : 'home';

        let initialPossession: 'home' | 'away' | null = null;
        if (winner === 'us') {
            initialPossession = choice === 'receive' ? ourTeam : opponentTeam;
        } else {
            initialPossession = choice === 'receive' ? opponentTeam : ourTeam;
        }
        
        setPossession(initialPossession);
        
        // Prepare initial formation
        setPlaybookTab(PlayType.SpecialTeams);
        const formationName = initialPossession === ourTeam 
            ? Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('kickoff return'))
            : Object.keys(specialTeamsFormations).find(name => name.toLowerCase().includes('kickoff'));
        
        if (formationName) setSelectedFormationName(formationName);

        try {
            await saveGameStateToFirebase(user.uid, selectedWeek, {
                coinToss: toss,
                possession: initialPossession
            });
            showToast('Game started!', 'success');
        } catch (error) {
            console.error("Error starting game:", error);
            showToast('Failed to start game in database.', 'error');
        }
    }, [user, homeAwayStatus, selectedWeek, specialTeamsFormations, showToast]);
    
    // Drives for football logic (downs, stats): manual score adjustments are not snaps. LOG-17 / W2-R-02
    const logicDrives = useMemo(() => calculateDrives(playHistory, { skipManual: true }), [playHistory]);
    const gameSummaryData = useMemo((): QuarterSummaryData | null => {
        if (playHistory.length === 0) return null;

        const formationStats: Record<string, FormationStats> = {};
        const allFormations = Object.assign({}, offenseFormations, defenseFormations, specialTeamsFormations);
        for (const name in allFormations) { // <-- Here we are iterating keys
            formationStats[name] = { playCount: 0, totalYards: 0, positivePlays: 0, negativePlays: 0, zeroYdPlays: 0, pointsScored: 0, attempts: 0, makes: 0 };
        }
        const topPerformers: QuarterSummaryData['topPerformers'] = { passers: {}, receivers: {}, runners: {}, tacklers: {}, interceptors: {}, kickers: {}, returners: {} };
    
        for (const play of playHistory) {
            if (formationStats[play.formationName]) {
                const stats = formationStats[play.formationName];
                stats.playCount++;
                const yards = play.yardsGained ?? 0;
                stats.totalYards += yards;
                
                const result = play.playResult;
                const isKickingFormation = play.formationName.toLowerCase().includes('pat') || play.formationName.toLowerCase().includes('p.a.t') || play.formationName.toLowerCase().includes('field goal');

                if (isKickingFormation) {
                    const successfulKicks = [PlayResult.PATGood, PlayResult.FieldGoalGood, PlayResult.PAT_1pt_ConversionGood, PlayResult.PAT_2pt_KickGood, PlayResult.Pass1ptConversionGood, PlayResult.Run1ptConversionGood];
                    const failedKicks = [PlayResult.PATFailed, PlayResult.FieldGoalFailed, PlayResult.PAT_1pt_ConversionFailed, PlayResult.PAT_2pt_KickFailed, PlayResult.Pass1ptConversionFailed, PlayResult.Run1ptConversionFailed];
                    const isKickingPlay = successfulKicks.includes(result as PlayResult) || failedKicks.includes(result as PlayResult);

                    if (isKickingPlay) {
                        stats.attempts = (stats.attempts || 0) + 1;
                        if (successfulKicks.includes(result as PlayResult)) {
                            stats.makes = (stats.makes || 0) + 1;
                            stats.pointsScored = (stats.pointsScored || 0) + calculateScoreAdjustments(result as PlayResult).ourScoreAdjustment;
                            stats.positivePlays++;
                        } else {
                            stats.negativePlays++;
                        }
                    } else { // It's a kicking formation, but not a kick play (e.g. penalty)
                        if (yards > 0) stats.positivePlays++;
                        else if (yards < 0) stats.negativePlays++;
                        else stats.zeroYdPlays++;
                    }
                } else { // Standard logic for non-kicking formations
                    if (yards > 0) stats.positivePlays++;
                    else if (yards < 0) stats.negativePlays++;
                    else stats.zeroYdPlays++;
                }
            }
           
            if (play.highlights) {
                const { passerId, receiverId, runnerId, tacklerId, interceptorId, kickerId, returnerId } = play.highlights;
                const yards = play.yardsGained ?? 0;
                const updatePerformer = (id: string | undefined, category: keyof typeof topPerformers, addYards: boolean) => {
                    if (!id) return;
                    const cat = topPerformers[category];
                    if (!cat[id]) cat[id] = { count: 0, yards: 0 };
                    cat[id].count++;
                    if (addYards) cat[id].yards += yards;
                };
                updatePerformer(passerId, 'passers', true);
                updatePerformer(receiverId, 'receivers', true);
                updatePerformer(runnerId, 'runners', true);
                updatePerformer(returnerId, 'returners', true);
                updatePerformer(tacklerId, 'tacklers', false);
                updatePerformer(interceptorId, 'interceptors', false);
                if (kickerId) {
                    const cat = topPerformers.kickers;
                    if (!cat[kickerId]) cat[kickerId] = { count: 0, yards: 0, attempts: 0, makes: 0 };
                    cat[kickerId].count++;
                    if (play.playResult === PlayResult.FieldGoalGood || play.playResult === PlayResult.FieldGoalFailed) {
                        cat[kickerId].attempts = (cat[kickerId].attempts || 0) + 1;
                        if (play.playResult === PlayResult.FieldGoalGood) cat[kickerId].makes = (cat[kickerId].makes || 0) + 1;
                    }
                }
            }
        }
        return { formationStats, topPerformers };
    }, [playHistory, offenseFormations, defenseFormations, specialTeamsFormations]);

    // Team stats (logic/teamStats.ts, unit tested). LOG-14: turnovers credited to the right team,
    // first downs from the down sequence, penalties not counted as offense.
    const { ourStats, opponentStats } = useMemo(() => computeTeamStats(playHistory, logicDrives), [playHistory, logicDrives]);

    // LOG-25: a finished game's saved result follows later play edits (it was written once at the
    // end of Q4, so the season record went stale after corrections).
    useEffect(() => {
        if (readOnly || !user?.uid || !selectedWeek || isWeekLoading || isInitialLoadRef.current) return;
        const saved = weekResults[selectedWeek];
        if (!saved) return;
        if (playHistory.length === 0) return; // never turn a finished game into 0-0 (W2-R-04)
        if (saved.ourScore === ourScore && saved.opponentScore === opponentScore) return;
        const timer = window.setTimeout(() => {
            const result = { ourScore, opponentScore };
            setWeekResults(prev => ({ ...prev, [selectedWeek]: result }));
            saveWeekResult(user.uid, selectedWeek, result).catch(err => console.error('Could not update game result:', err));
        }, 2000);
        return () => window.clearTimeout(timer);
    }, [readOnly, user, selectedWeek, isWeekLoading, weekResults, ourScore, opponentScore, loadSettledTick, playHistory.length]);

    const seasonRecord = useMemo(() => {
        let wins = 0;
        let losses = 0;
        let ties = 0;

        if (!weekResults) {
            return { wins, losses, ties };
        }

        for (const week in weekResults) {
            // Only games still on the schedule (older deletes could leave a result behind). W1-R-06
            if (!seasonWeeks.includes(week)) continue;
            const result = weekResults[week];
            if (result && typeof result.ourScore === 'number' && typeof result.opponentScore === 'number') {
                if (result.ourScore > result.opponentScore) {
                    wins++;
                } else if (result.ourScore < result.opponentScore) {
                    losses++;
                } else {
                    ties++;
                }
            }
        }
        return { wins, losses, ties };
    }, [weekResults, seasonWeeks]);

    const calculateQuarterSummary = useCallback((quarterPlays: Play[]): QuarterSummaryData => {
        const formationStats: Record<string, FormationStats> = {};
        const topPerformers: QuarterSummaryData['topPerformers'] = { passers: {}, receivers: {}, runners: {}, tacklers: {}, interceptors: {}, kickers: {}, returners: {} };
        for (const play of quarterPlays) {
            if (!formationStats[play.formationName]) formationStats[play.formationName] = { playCount: 0, totalYards: 0, positivePlays: 0, negativePlays: 0, zeroYdPlays: 0, pointsScored: 0, attempts: 0, makes: 0 };
            const stats = formationStats[play.formationName];
            stats.playCount++;
            const yards = play.yardsGained ?? 0;
            stats.totalYards += yards;

            const result = play.playResult;
            const isKickingFormation = play.formationName.toLowerCase().includes('pat') || play.formationName.toLowerCase().includes('p.a.t') || play.formationName.toLowerCase().includes('field goal');
    
            if (isKickingFormation) {
                const successfulKicks = [
                    PlayResult.PATGood, PlayResult.FieldGoalGood,
                    PlayResult.PAT_1pt_ConversionGood, PlayResult.PAT_2pt_KickGood,
                    PlayResult.Pass1ptConversionGood, PlayResult.Run1ptConversionGood
                ];
                const failedKicks = [
                    PlayResult.PATFailed, PlayResult.FieldGoalFailed,
                    PlayResult.PAT_1pt_ConversionFailed, PlayResult.PAT_2pt_KickFailed,
                    PlayResult.Pass1ptConversionFailed, PlayResult.Run1ptConversionFailed
                ];
                const isKickingPlay = successfulKicks.includes(result as PlayResult) || failedKicks.includes(result as PlayResult);
        
                if (isKickingPlay) {
                    stats.attempts = (stats.attempts || 0) + 1;
                    if (successfulKicks.includes(result as PlayResult)) {
                        stats.makes = (stats.makes || 0) + 1;
                        stats.pointsScored = (stats.pointsScored || 0) + calculateScoreAdjustments(result as PlayResult).ourScoreAdjustment;
                        stats.positivePlays++;
                    } else {
                        stats.negativePlays++;
                    }
                } else {
                    if (yards > 0) stats.positivePlays++;
                    else if (yards < 0) stats.negativePlays++;
                    else stats.zeroYdPlays++;
                }
            } else {
                if (yards > 0) stats.positivePlays++;
                else if (yards < 0) stats.negativePlays++;
                else stats.zeroYdPlays++;
            }

            if (play.highlights) {
                const { passerId, receiverId, runnerId, tacklerId, interceptorId, kickerId, returnerId } = play.highlights;
                const updatePerformer = (id: string | undefined, category: keyof typeof topPerformers, addYards: boolean) => {
                    if (!id) return;
                    const cat = topPerformers[category];
                    if (!cat[id]) cat[id] = { count: 0, yards: 0 };
                    cat[id].count++;
                    if (addYards) cat[id].yards += yards;
                };
                updatePerformer(passerId, 'passers', true);
                updatePerformer(receiverId, 'receivers', true);
                updatePerformer(runnerId, 'runners', true);
                updatePerformer(returnerId, 'returners', true);
                updatePerformer(tacklerId, 'tacklers', false);
                updatePerformer(interceptorId, 'interceptors', false);
                if (kickerId) {
                    const cat = topPerformers.kickers;
                    if (!cat[kickerId]) cat[kickerId] = { count: 0, yards: 0, attempts: 0, makes: 0 };
                    cat[kickerId].count++;
                    if (play.playResult === PlayResult.FieldGoalGood || play.playResult === PlayResult.FieldGoalFailed) {
                        cat[kickerId].attempts = (cat[kickerId].attempts || 0) + 1;
                        if (play.playResult === PlayResult.FieldGoalGood) cat[kickerId].makes = (cat[kickerId].makes || 0) + 1;
                    }
                }
            }
        }
        return { formationStats, topPerformers };
    }, []);

    const startNextQuarter = useCallback(async () => {
        if (currentQuarter < 4) {
            const nextQuarter = currentQuarter + 1;
            setCurrentQuarter(nextQuarter);
            setGameTime(10 * 60);
            setIsClockRunning(false);
            if (nextQuarter === 3) { setHomeTimeouts(3); setAwayTimeouts(3); }
        } else {
            const newWeekResults = {
                ...weekResults,
                [selectedWeek]: { ourScore, opponentScore }
            };
            const newSchedule = {
                weeks: seasonWeeks,
                opponents: opponentNames,
                homeAway: homeAwayStatus,
                dates: weekDates,
                results: newWeekResults,
            };
            setSyncState('syncing');
            try {
                await saveSchedule(user.uid, newSchedule);
                setSyncState('synced');
                showToast('Game result saved!', 'success');
                setIsReportsModalOpen(true);
            } catch (e) {
                setSyncState('offline');
                showToast('Could not save game result.', 'error');
            }
        }
        setIsQuarterSummaryModalOpen(false);
        setQuarterSummaryData(null);
        setQuarterPlaysForSummary([]);
    }, [currentQuarter, weekResults, selectedWeek, ourScore, opponentScore, seasonWeeks, opponentNames, homeAwayStatus, weekDates, user, showToast]);

    const handleQuarterEnd = useCallback((quarter: number) => {
        // Q1 & Q3: Show prompt only
        if (quarter === 1 || quarter === 3) {
            setQuarterPlaysForSummary([]);
            setQuarterSummaryData(null);
            setIsQuarterSummaryModalOpen(true);
            return;
        }
        
        // Q2: Halftime report
        if (quarter === 2) {
            const halftimePlays = playHistory.filter(p => p.quarter === 1 || p.quarter === 2);
            if (halftimePlays.length === 0) {
                startNextQuarter(); // Nothing to show, just advance
                return;
            }
            const summary = calculateQuarterSummary(halftimePlays);
            setQuarterPlaysForSummary(halftimePlays);
            setQuarterSummaryData(summary);
            setIsQuarterSummaryModalOpen(true);
            return;
        }

        // Q4: End of game report
        if (quarter === 4) {
            const gamePlays = playHistory; // All plays for the whole game
            if (gamePlays.length === 0) {
                startNextQuarter();
                return;
            }
            const summary = calculateQuarterSummary(gamePlays);
            setQuarterPlaysForSummary(gamePlays);
            setQuarterSummaryData(summary);
            setIsQuarterSummaryModalOpen(true);
            return;
        }
    }, [playHistory, calculateQuarterSummary, startNextQuarter]);

    const handleUndo = () => {
        if (undoStack.length > 0) {
            const lastPlayHistory = undoStack[undoStack.length - 1];
            // Find the play that was added. It's in the current history but not the previous one.
            const playToDelete = playHistory.find(p => !lastPlayHistory.some(lp => lp.timestamp === p.timestamp));
            if (playToDelete) {
                if (!selectedWeek) {
                    showToast('No week selected. Cannot delete play.', 'error');
                    return;
                }
                deletePlay(user.uid, selectedWeek, playToDelete).catch(err => { // Delete from DB
                    console.error('Undo failed:', err);
                    showToast('Undo could not be saved. Check connection.', 'error');
                });
            }
            
            const newUndoStack = undoStack.slice(0, undoStack.length - 1);
            setRedoStack(prev => [...prev, playHistory]); // current history becomes the redo state
            setUndoStack(newUndoStack);

            // Undo reverses newly added plays (decision 5 in the report: edits/deletes are not undone yet).
            showToast(playToDelete ? 'Undo successful.' : 'Nothing to undo: only newly added plays can be undone.', 'info');
        }
    };
    
    const handleRedo = () => {
        if (redoStack.length > 0) {
            const nextPlayHistory = redoStack[redoStack.length - 1];
            // Find the play that was undone. It's in the next history but not the current one.
            const playToAdd = nextPlayHistory.find(p => !playHistory.some(lp => lp.timestamp === p.timestamp));
             if (playToAdd) {
                if (!selectedWeek) {
                    showToast('No week selected. Cannot save play.', 'error');
                    return;
                }
                savePlay(user.uid, selectedWeek, playToAdd).catch(err => { // Re-add to DB
                    console.error('Redo failed:', err);
                    showToast('Redo could not be saved. Check connection.', 'error');
                });
            }
            
            const newRedoStack = redoStack.slice(0, redoStack.length - 1);
            setUndoStack(prev => [...prev, playHistory]); // current history becomes undo state
            setRedoStack(newRedoStack);
            
            showToast('Redo successful.', 'info');
        }
    };

    const handleTabChange = useCallback((tab: ActiveTab) => {
        const currentIndex = activeTabIndexRef.current;
        const newIndex = tabOrder.indexOf(tab);
        if (newIndex > currentIndex) setAnimationClass('animate-slide-in-from-right');
        else if (newIndex < currentIndex) setAnimationClass('animate-slide-in-from-left');
        activeTabIndexRef.current = newIndex;
        setActiveTab(tab);
    }, []);

    const handleInitiateInsert = useCallback((index: number) => {
        setInsertionIndex(index);
        handleTabChange('game');
        showToast(`Inserting a play before Play #${index + 1}. Select a formation.`, 'info');
    }, [handleTabChange, showToast]);

    const handleCancelInsert = useCallback(() => {
        setInsertionIndex(null);
        showToast('Play insertion cancelled.', 'info');
    }, [showToast]);

    const handleToggleClock = useCallback(() => setIsClockRunning(prev => !prev), []);

    // ---- Game clock (LOG-11) ----------------------------------------------------------
    // The clock is computed from real elapsed time since `clockAnchor`, so it stays right when
    // the tablet sleeps or the app is in the background (counted ticks stopped then). The anchor is
    // saved with the game, which lets Gamecast viewers show the same running clock.
    const handleQuarterEndRef = useRef(handleQuarterEnd);
    handleQuarterEndRef.current = handleQuarterEnd;
    const currentQuarterRef = useRef(currentQuarter);
    currentQuarterRef.current = currentQuarter;

    // Coach device that doesn't own the running clock: show its time (like Gamecast) so the screen is
    // right and pressing Start continues from the real time. It never ends the quarter. R3-01
    useEffect(() => {
        if (readOnly || isClockRunning || !foreignClock) return;
        const update = () => {
            const remaining = Math.max(0, foreignClock.value - Math.floor((Date.now() - foreignClock.since) / 1000));
            if (remaining !== gameTimeRef.current) setGameTime(remaining);
        };
        update();
        const timer = window.setInterval(update, 250);
        return () => window.clearInterval(timer);
    }, [readOnly, isClockRunning, foreignClock]);

    // Coach: set the anchor when the clock starts, clear it when it stops.
    useEffect(() => {
        if (readOnly) return;
        if (isClockRunning && !clockAnchorRef.current) {
            lastTickValueRef.current = gameTimeRef.current;
            setForeignClock(null); // this device now owns the clock
            setClockAnchor({ since: Date.now(), value: gameTimeRef.current, by: CLOCK_ID });
        } else if (!isClockRunning && clockAnchorRef.current) {
            setClockAnchor(null);
        }
    }, [isClockRunning, readOnly]);

    // Coach: a game-time change that isn't a tick (play duration, manual edit) moves the anchor.
    useEffect(() => {
        if (readOnly || !isClockRunning || !clockAnchorRef.current) return;
        if (gameTime !== lastTickValueRef.current) {
            lastTickValueRef.current = gameTime;
            setClockAnchor({ since: Date.now(), value: gameTime, by: CLOCK_ID });
        }
    }, [gameTime, isClockRunning, readOnly]);

    useEffect(() => {
        if (!isClockRunning || !clockAnchor) return;
        let ended = false;
        const update = () => {
            const remaining = clockAnchor.value - Math.floor((Date.now() - clockAnchor.since) / 1000);
            const next = Math.max(0, remaining);
            if (next !== gameTimeRef.current) {
                lastTickValueRef.current = next;
                setGameTime(next);
            }
            if (next <= 0 && !readOnly && !ended) {
                // Quarter end runs once, outside any state updater (StrictMode-safe). HLT-04/LOG-11
                ended = true;
                setIsClockRunning(false);
                handleQuarterEndRef.current(currentQuarterRef.current);
            }
        };
        update();
        const timer = window.setInterval(update, 250);
        return () => window.clearInterval(timer);
    }, [isClockRunning, clockAnchor, readOnly]);

    const handleGameTimeChange = useCallback((newTimeInSeconds: number) => setGameTime(newTimeInSeconds), []);
    const handlePossessionChange = useCallback((team: 'home' | 'away') => setPossession(team), []);
    
    const handleUseTimeout = useCallback((team: 'home' | 'away') => {
        if (team === 'home') {
            setHomeTimeouts(prev => Math.max(0, prev - 1));
        } else {
            setAwayTimeouts(prev => Math.max(0, prev - 1));
        }
        setIsClockRunning(false); // Timeout stops the clock
    }, []);

    const playersWithStats = useMemo(() => {
        const statsMap: Record<string, { offense: number; defense: number; specialTeams: number; time: number }> = {};
        
        players.forEach(p => {
            statsMap[p.id] = { offense: 0, defense: 0, specialTeams: 0, time: 0 };
        });

        playHistory.forEach(play => {
            if (!play.playerIds) return;
            const duration = play.playDuration || 0;
            play.playerIds.forEach(id => {
                if (!statsMap[id]) statsMap[id] = { offense: 0, defense: 0, specialTeams: 0, time: 0 };
                
                if (play.type === PlayType.Offense) statsMap[id].offense++;
                else if (play.type === PlayType.Defense) statsMap[id].defense++;
                else if (play.type === PlayType.SpecialTeams) statsMap[id].specialTeams++;
                
                statsMap[id].time += duration;
            });
        });

        return players.map(p => ({
            ...p,
            offensePlayCount: statsMap[p.id]?.offense || 0,
            defensePlayCount: statsMap[p.id]?.defense || 0,
            specialTeamsPlayCount: statsMap[p.id]?.specialTeams || 0,
            timeOnField: statsMap[p.id]?.time || 0,
        }));
    }, [players, playHistory]);

    const lastPlay = playHistory.length > 0 ? playHistory[playHistory.length - 1] : undefined;
    
    // Suggested down/distance/spot for the next snap (logic/fieldPosition.ts, unit tested).
    // Manual score adjustments are not plays and are skipped. LOG-05, LOG-07, LOG-17
    const stateAfter = useCallback((history: Play[], drives: Drive[]): NextPlayState => {
        let lastIndex = history.length - 1;
        while (lastIndex >= 0 && isManualAdjustment(history[lastIndex])) lastIndex--;
        if (lastIndex < 0) return DEFAULT_NEXT_PLAY_STATE;
        const drive = drives.find(d => d.plays.some(p => p.originalIndex === lastIndex));
        const isOurDrive = !drive || drive.team !== PlayType.Defense;
        return computeNextPlayState(history[lastIndex], drive?.plays.map(p => p.play), isOurDrive);
    }, []);

    const nextPlayState = useMemo(() => stateAfter(playHistory, logicDrives), [stateAfter, playHistory, logicDrives]);

    // When inserting a play, suggestions come from the play before the insertion point. LOG-13
    const suggestedPlayState = useMemo(() => {
        if (insertionIndex === null) return nextPlayState;
        const before = playHistory.slice(0, insertionIndex);
        return stateAfter(before, calculateDrives(before, { skipManual: true }));
    }, [insertionIndex, nextPlayState, playHistory, stateAfter]);

    const downAndDistance = useMemo(() => {
        if (playHistory.length === 0) return "1st & 10";
        if (nextPlayState.down > 4) return `Turnover on Downs`;
        return formatDownAndDistance(nextPlayState.down, nextPlayState.distance);
    }, [nextPlayState, playHistory.length]);
    
    const handleOpenReportsModal = () => setIsReportsModalOpen(true);
    
    const handleImportGame = (jsonString: string) => {
        try {
            const data = JSON.parse(jsonString);
            if(window.confirm('This will overwrite all current game data for this week. Are you sure?')) {
                // Basic validation
                if (data.playHistory && data.players && data.ourScore !== undefined) {
                const historyWithSets = (data.playHistory || []).map((p: any) => ({ ...p, playerIds: new Set(p.playerIds) }));
                    const recalculatedHistory = recalculateAllScores(historyWithSets);
                    const lastPlay = recalculatedHistory[recalculatedHistory.length - 1];

                    const loadedState = {
                        ...data,
                        playHistory: recalculatedHistory,
                        ourScore: lastPlay?.ourScore ?? 0,
                        opponentScore: lastPlay?.opponentScore ?? 0,
                    };
                    saveGameStateToFirebase(user.uid, selectedWeek, loadedState);
                    showToast('Game data imported successfully.', 'success');
                } else {
                    throw new Error("Invalid game data format.");
                }
            }
        } catch(e) {
            console.error("Import error:", e);
            showToast('Failed to import game data. Invalid file.', 'error');
        }
        setIsReportsModalOpen(false);
    };

    const handleClosePlayDetails = useCallback(() => {
        setIsPlayDetailsModalOpen(false);
        tempPlayData.current = null;
    }, []);

    const handleUpdatePlayer = useCallback(async (playerId: string, updates: Partial<Player>) => {
        setSyncState('syncing');
        const originalPlayers = players;
        setPlayers(currentPlayers => currentPlayers.map(p => p.id === playerId ? { ...p, ...updates } : p));
        try {
            await updatePlayerInAllWeeks(user.uid, seasonWeeks, playerId, updates);
            setSyncState('synced');
            showToast('Player updated successfully across all weeks.', 'success');
        } catch (error) {
            console.error("Error updating player:", error);
            setSyncState('offline');
            showToast('Failed to update player.', 'error');
            setPlayers(originalPlayers);
        }
    }, [user, seasonWeeks, showToast, players]);
    
    const handleDeletePlayer = useCallback(async (playerId: string) => {
        setSyncState('syncing');
        // LOG-16: remove the player on screen right away. Our own write's snapshot is filtered while
        // syncing, so without this the next autosave wrote the deleted player back into the week.
        setPlayers(prev => prev.filter(p => p.id !== playerId));
        setCurrentLineups(prev => {
            const next: Record<string, (string | null)[]> = {};
            for (const name in prev) next[name] = prev[name].map(id => id === playerId ? null : id);
            return next;
        });
        setDepthChart(prev => {
            const next: Record<string, string[]> = {};
            for (const group in prev) next[group] = (prev[group] || []).filter(id => id !== playerId);
            return next;
        });
        try {
            await deletePlayerFromAllWeeks(user.uid, seasonWeeks, playerId);
            setSyncState('synced');
            showToast('Player deleted from all weeks.', 'success');
        } catch (error) {
            console.error("Error deleting player: ", error);
            setSyncState('offline');
            showToast('Failed to delete player.', 'error');
        }
    }, [user, seasonWeeks, showToast]);

    const handleAddPlayer = async (player: { jerseyNumber: number; name: string; position: string; status: PlayerStatus; imageUrl?: string }) => {
        const newId = `player_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const newPlayer: Player = {
            ...player,
            id: newId,
            offensePlayCount: 0,
            defensePlayCount: 0,
            specialTeamsPlayCount: 0,
            timeOnField: 0,
            imageUrl: player.imageUrl || DEFAULT_PLAYER_IMAGE,
        };
    
        // Store original players for potential rollback
        const originalPlayers = players;
    
        // Optimistic update
        setPlayers(prevPlayers => [...prevPlayers, newPlayer].sort((a, b) => a.jerseyNumber - b.jerseyNumber));
        setSyncState('syncing');
        
        try {
            await addPlayerToAllWeeks(user.uid, seasonWeeks, newPlayer, weekHasOwnRosterRef.current ? selectedWeek : undefined);
            // The listener will eventually update state from Firestore, solidifying the change.
            setSyncState('synced');
            showToast('Player added to all weeks.', 'success');
        } catch (error) {
            console.error('Error adding player:', error);
            // Rollback on error
            setPlayers(originalPlayers);
            setSyncState('offline');
            showToast('Failed to add player. Reverting change.', 'error');
        }
    };
    
    const handleRosterImport = async (importedPlayers: ImportedRosterPlayer[]) => {
        setSyncState('syncing');
        const updatedPlayers = [...players];
        let updatedCount = 0;
        let addedCount = 0;
        // Match by name first; fall back to jersey only when that jersey's current player isn't also
        // in the import by name (two players swapping numbers used to collide). LOG-19
        const importedNames = new Set(importedPlayers.map(i => i.name.toLowerCase()));
        for (const imp of importedPlayers) {
            let existingPlayerIndex = updatedPlayers.findIndex(p => p.name.toLowerCase() === imp.name.toLowerCase());
            if (existingPlayerIndex === -1) {
                existingPlayerIndex = updatedPlayers.findIndex(p => p.jerseyNumber === imp.jerseyNumber && !importedNames.has(p.name.toLowerCase()));
            }
            if (existingPlayerIndex > -1) {
                const existingPlayer = updatedPlayers[existingPlayerIndex];
                updatedPlayers[existingPlayerIndex] = { ...existingPlayer, jerseyNumber: imp.jerseyNumber, position: imp.position, status: imp.status, imageUrl: existingPlayer.imageUrl || DEFAULT_PLAYER_IMAGE };
                updatedCount++;
            } else {
                const newId = `player_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
                const newPlayer: Player = { id: newId, jerseyNumber: imp.jerseyNumber, name: imp.name, position: imp.position, status: imp.status, offensePlayCount: 0, defensePlayCount: 0, specialTeamsPlayCount: 0, timeOnField: 0, imageUrl: DEFAULT_PLAYER_IMAGE };
                updatedPlayers.push(newPlayer);
                addedCount++;
            }
        }
        try {
            await updateRosterForAllWeeks(user.uid, seasonWeeks, updatedPlayers);
            setPlayers(updatedPlayers.sort((a,b) => a.jerseyNumber - b.jerseyNumber));
            setSyncState('synced');
            showToast(`Roster updated: ${addedCount} added, ${updatedCount} updated.`, 'success');
        } catch (error) {
            console.error("Error updating roster from import:", error);
            setSyncState('offline');
            showToast("Failed to update roster.", 'error');
        }
    };
    
    const handleLineupConfirm = useCallback((playType: PlayType, selectedPlayerIds: Set<string>, formationName: string, lineup: (string | null)[]) => {
        const formationData = getFormationsForType(playType, offenseFormations, defenseFormations, specialTeamsFormations)[formationName];
        if (!formationData) return;

        tempPlayData.current = {
            playType,
            playerIds: selectedPlayerIds,
            formationName,
            lineup,
            formationPositions: formationData.positions,
        };
        setIsPlayDetailsModalOpen(true);
    }, [offenseFormations, defenseFormations, specialTeamsFormations]);
    
    const handleUpdateLineup = useCallback((formationName: string, lineup: (string | null)[], playType: PlayType) => {
        setCurrentLineups(prev => ({ ...prev, [formationName]: lineup }));
    }, []);

    const handleResetLineupToDefault = useCallback((formationName: string) => {
        setCurrentLineups(prev => {
            const newCurrentLineups = { ...prev };
            delete newCurrentLineups[formationName];
            return newCurrentLineups;
        });
        showToast(`Default lineup for ${formationName} loaded.`, 'info');
    }, [showToast]);

    const handleSavePlayDetails = useCallback((details: Partial<Play>) => {
        if (!tempPlayData.current) return;
        const { playType, playerIds, formationName, lineup } = tempPlayData.current;

        let finalDetails = Object.assign({}, details);
        // A live penalty only exists on results that allow one (not penalties, tries or kicks that lead to one). W5-03
        if (finalDetails.livePenalty && !canHaveLivePenalty(finalDetails.playResult)) delete finalDetails.livePenalty;
        const startLine = finalDetails.startYardLine ?? 0;
        const yardsGained = finalDetails.yardsGained ?? 0;

        // Automatic touchdown. A live penalty enforced from the previous spot wipes the play out (no touchdown);
        // from the end of the play the touchdown stands and the foul is dropped. W5-R (M2)
        const auto = resolveAutoTouchdown(playType, finalDetails.playResult, startLine, yardsGained, finalDetails.livePenalty);
        finalDetails.playResult = auto.playResult;
        if (auto.livePenalty) finalDetails.livePenalty = auto.livePenalty; else delete finalDetails.livePenalty;

        // LOG-13: an inserted play belongs between its neighbours, so it takes the quarter and game
        // time of the play before the insertion point (it used to get the live clock and land at the end).
        const isInserting = insertionIndex !== null && insertionIndex < playHistory.length;
        const slot = isInserting ? insertionSlot(playHistory, insertionIndex!) : null;
        if (isInserting && !slot) {
            showToast('Could not place the play there. Please try inserting it again.', 'error');
            return;
        }
        if (slot?.gameTime) finalDetails.gameTime = slot.gameTime;
        const basePlay = {
            type: playType, formationName, playerIds, lineup,
            timestamp: slot ? slot.timestamp : Date.now(),
            quarter: slot ? (slot.quarter ?? currentQuarter) : currentQuarter,
        };

        // Calculate current score before saving
        const currentScore = playHistory.reduce((acc, p) => {
            const adj = calculateScoreAdjustments(p.playResult as PlayResult);
            return {
                our: acc.our + adj.ourScoreAdjustment + (p.manualOurScoreAdjustment || 0),
                opp: acc.opp + adj.opponentScoreAdjustment + (p.manualOpponentScoreAdjustment || 0)
            };
        }, { our: 0, opp: 0 });

        const playAdjustment = calculateScoreAdjustments(finalDetails.playResult as PlayResult);
        const newOurScore = currentScore.our + playAdjustment.ourScoreAdjustment + (finalDetails.manualOurScoreAdjustment || 0);
        const newOpponentScore = currentScore.opp + playAdjustment.opponentScoreAdjustment + (finalDetails.manualOpponentScoreAdjustment || 0);

        const newPlay: Play = Object.assign({}, basePlay, finalDetails, { 
            ourScore: newOurScore, 
            opponentScore: newOpponentScore,
            yardsGained: finalDetails.yardsGained ?? 0
        });
        // Penalty yards are a distance; "penalty on" gives the direction (see offenseYards). W2-R-03
        if (newPlay.playResult === PlayResult.PenaltyAccepted) newPlay.penaltySigned = true;

        // Update main game clock from play duration (not for a play inserted into the past)
        if (!isInserting && newPlay.playDuration && typeof newPlay.playDuration === 'number' && newPlay.playDuration > 0 && newPlay.gameTime) {
            const startTimeSeconds = parseGameTime(newPlay.gameTime);
            setGameTime(Math.max(0, startTimeSeconds - newPlay.playDuration));
        }

        const wasOffensivePlay = newPlay.type === PlayType.Offense;
        const wasThirdDown = newPlay.down === 3;
        const wasFourthDown = newPlay.down === 4;
        const situation = isInserting ? suggestedPlayState : nextPlayState;
        const distanceNeeded = typeof situation.distance === 'number' ? situation.distance : (newPlay.type === PlayType.Defense ? (newPlay.startYardLine ?? 0) : 100 - (newPlay.startYardLine ?? 0));
        // Penalty yards count in the direction of the team that committed it. LOG-07
        const liveFoul = activeLivePenalty(newPlay);
        const gainedFirstDown = offenseYards(newPlay, newPlay.startYardLine) >= distanceNeeded || newPlay.isAutoFirstDown || !!liveFoul?.autoFirstDown;
        // A live penalty replays the down (unless the down is lost), so it is neither a conversion nor a failure. W5-03
        const liveReplay = !!liveFoul && !liveFoul.lossOfDown;
        const isPenaltyPlay = isAcceptedPenalty(newPlay) || isOffsettingPenalty(newPlay) || newPlay.playResult === PlayResult.PenaltyDeclined;

        // Smart 4th Down Logic: If it's 4th down and they don't gain the first down, it's a turnover on downs.
        // LOG-08: only ordinary plays convert; penalties, scores, turnovers and kicks never do.
        if (shouldConvertToTurnoverOnDowns(newPlay, !!gainedFirstDown || liveReplay)) {
            newPlay.playResult = PlayResult.TurnoverOnDowns;
        }

        const newPossession = calculatePossessionAfterPlay(newPlay);
        const currentHomeStatus = homeAwayStatus[selectedWeek] || 'Home';
        const ourTeam = currentHomeStatus === 'Home' ? 'home' : 'away';
        const possessionWasLostOnPlay = newPossession !== ourTeam;
        
        // Smart Possession Notification (live plays only)
        if (!isInserting && possession !== null && newPossession !== possession) {
            const homeTeamName = currentHomeStatus === 'Home' ? teamName : (opponentNames[selectedWeek] || 'Opponent');
            const awayTeamName = currentHomeStatus === 'Away' ? teamName : (opponentNames[selectedWeek] || 'Opponent');
            const newTeamName = newPossession === 'home' ? homeTeamName : awayTeamName;
            showToast(`Possession changed to ${newTeamName}`, 'info');
        }

        // A penalty replays 3rd down, so it never asks the 4th-down question. LOG-07
        const shouldShowFourthDownModal = !isInserting && !isPenaltyPlay && !liveReplay && wasThirdDown && wasOffensivePlay && !gainedFirstDown && !possessionWasLostOnPlay;

        setUndoStack(prev => [...prev, playHistory]);
        setRedoStack([]);

        if (!selectedWeek) {
            showToast('No week selected. Cannot save play.', 'error');
            return;
        }

        savePlay(user.uid, selectedWeek, newPlay).catch(err => {
            showToast('Failed to save play. Data may be out of sync.', 'error');
        });
        
        const tempNewHistory = [...playHistory.slice(0, insertionIndex ?? playHistory.length), newPlay, ...playHistory.slice(insertionIndex ?? playHistory.length)].sort(sortPlays);

        // Inserting a past play does not change the live game (possession, playbook, clock). LOG-13
        if (!isInserting) {
            setPossession(newPossession);
            updatePlaybookTabAfterStateChange(tempNewHistory, newPossession);

            const shouldClockRun = shouldClockRunAfterPlay(newPlay.playResult as PlayResult);
            setIsClockRunning(shouldClockRun);
        }

        if (shouldShowFourthDownModal) {
            setIsFourthDownModalOpen(true);
        }

        if (insertionIndex !== null) {
            setInsertionIndex(null);
            // We can't know the final index after resorting, so we'll just scroll to the end
            // which is the most likely place. A better solution would involve finding the play post-sort.
            setScrollToPlayIndex(tempNewHistory.length - 1);
        }
        
        handleClosePlayDetails();
    }, [playHistory, insertionIndex, currentQuarter, calculatePossessionAfterPlay, updatePlaybookTabAfterStateChange, homeStatus, handleClosePlayDetails, nextPlayState, suggestedPlayState, selectedWeek, user, showToast]);

    const handleScoreChange = useCallback((newOurScore: number, newOpponentScore: number) => {
        const diffUs = newOurScore - ourScore;
        const diffThem = newOpponentScore - opponentScore;

        if (diffUs === 0 && diffThem === 0) return;

        const manualPlay: Play = {
            type: PlayType.SpecialTeams,
            playResult: 'Manual Adjustment' as PlayResult,
            formationName: 'Score Override',
            playerIds: new Set(),
            down: lastPlay ? lastPlay.down : 1,
            distance: lastPlay ? lastPlay.distance : 10,
            startYardLine: lastPlay ? lastPlay.startYardLine : 25,
            yardsGained: 0,
            gameTime: formatTime(gameTime),
            quarter: currentQuarter,
            timestamp: Date.now(),
            manualOurScoreAdjustment: diffUs,
            manualOpponentScoreAdjustment: diffThem,
            ourScore: newOurScore,
            opponentScore: newOpponentScore,
            highlights: {}
        };
        
        setUndoStack(prev => [...prev, playHistory]);
        setRedoStack([]);
        if (!selectedWeek) {
            showToast('No week selected. Cannot apply custom scores.', 'error');
            return;
        }

        savePlay(user.uid, selectedWeek, manualPlay).catch(err => {
            showToast('Failed to save manual score play.', 'error');
        });

        // Still update the state immediately for responsiveness
        setOurScore(newOurScore);
        setOpponentScore(newOpponentScore);
        setPlayHistory(prev => {
            const newHistory = [...prev, manualPlay];
            newHistory.sort((a,b) => a.timestamp - b.timestamp);
            return newHistory; // The onSnapshot recalculates later, this is just for optimistic updating
        });
    }, [ourScore, opponentScore, lastPlay, gameTime, currentQuarter, playHistory, selectedWeek, user, showToast]);

    // LOG-23: remember which play (by its id = timestamp) is being edited, not just its position,
    // so a re-sort while the editor is open can't save over a different play.
    const editingPlayTimestampRef = useRef<number | null>(null);
    const handleEditPlay = (index: number) => {
        editingPlayTimestampRef.current = playHistory[index]?.timestamp ?? null;
        setEditingPlayIndex(index);
    };
    const handleSaveEditedPlay = (newPlayerIds: Set<string>, newLineup: (string | null)[], newFormationName: string, newDetails: Partial<Play>) => {
        if(editingPlayIndex === null) return;

        const playIndex = editingPlayTimestampRef.current !== null
            ? playHistory.findIndex(p => p.timestamp === editingPlayTimestampRef.current)
            : editingPlayIndex;
        if (playIndex < 0) {
            showToast('That play changed while you were editing it. Please try again.', 'error');
            setEditingPlayIndex(null);
            return;
        }
        const originalPlay = playHistory[playIndex];
        const details: Partial<Play> = { ...newDetails };
        // LOG-18: scores are recalculated from results, so an edited score is kept as a manual
        // adjustment on this play (the typed score used to be overwritten a second later).
        const prev = playIndex > 0 ? playHistory[playIndex - 1] : undefined;
        const before = { our: prev?.ourScore || 0, opp: prev?.opponentScore || 0 };
        const resultAdj = calculateScoreAdjustments((details.playResult ?? originalPlay.playResult) as PlayResult);
        if (typeof details.ourScore === 'number') {
            details.manualOurScoreAdjustment = details.ourScore - (before.our + resultAdj.ourScoreAdjustment);
        }
        if (typeof details.opponentScore === 'number') {
            details.manualOpponentScoreAdjustment = details.opponentScore - (before.opp + resultAdj.opponentScoreAdjustment);
        }
        const updatedPlay: Play = { ...originalPlay, playerIds: newPlayerIds, lineup: newLineup, formationName: newFormationName, ...details };
        // A play changed INTO an accepted penalty uses the Wave 2 meaning (yards = distance, side from
        // "penalty on"); an existing penalty keeps its original meaning. R2-04
        if (updatedPlay.playResult === PlayResult.PenaltyAccepted && originalPlay.playResult !== PlayResult.PenaltyAccepted) {
            updatedPlay.penaltySigned = true;
        }
        
        setUndoStack(prev => [...prev, playHistory]);
        setRedoStack([]);
        
        if (!selectedWeek) {
            showToast('No week selected. Cannot update play.', 'error');
            return;
        }
        savePlay(user.uid, selectedWeek, updatedPlay).catch(err => {
            showToast('Failed to update play.', 'error');
        });
        
        setEditingPlayIndex(null);
        editingPlayTimestampRef.current = null;
        showToast('Play updated. Scores will recalculate.', 'success');
    };
    const handleDeletePlay = (index: number) => {
        if (window.confirm('Are you sure you want to delete this play?')) {
            const playToDelete = playHistory[index];
            
            setUndoStack(prev => [...prev, playHistory]);
            setRedoStack([]);

            if (!selectedWeek) {
                showToast('No week selected. Cannot delete play.', 'error');
                return;
            }
            deletePlay(user.uid, selectedWeek, playToDelete).catch(err => {
                showToast('Failed to delete play.', 'error');
            });
            
            showToast('Play deleted.', 'success');
        }
    };
    const handleReorderPlay = (draggedIndex: number, targetIndex: number) => {
        showToast('Reordering plays is currently disabled to improve performance.', 'info');
    };

    const handleEditFormation = (playType: PlayType, formationName: string) => setEditingFormation({ playType, name: formationName, isCreating: false });
    const handleCreateFormation = (playType: PlayType) => setEditingFormation({ playType, isCreating: true });
    
    const handleSaveFormation = async (playType: PlayType, formationName: string, formation: Formation, originalName?: string) => {
        setSyncState('syncing');
        const key = getFormationsKey(playType);
        if (!key) {
            showToast('Invalid play type for saving formation.', 'error');
            setSyncState('idle');
            return;
        }
    
        const userFormations = {
            offense: userOffenseFormations,
            defense: userDefenseFormations,
            specialTeams: userSpecialTeamsFormations,
        };
    
        const currentUserFormationSet = { ...userFormations[key] };
    
        if (originalName && originalName !== formationName) {
            delete currentUserFormationSet[originalName];
        }
        currentUserFormationSet[formationName] = formation;
    
        const formationsToSave = {
            offense: key === 'offense' ? currentUserFormationSet : userOffenseFormations,
            defense: key === 'defense' ? currentUserFormationSet : userDefenseFormations,
            specialTeams: key === 'specialTeams' ? currentUserFormationSet : userSpecialTeamsFormations,
        };
        
        try {
            await saveUserSettingsToFirebase(user.uid, { formations: formationsToSave });
            setSyncState('synced');
            showToast(`Formation "${formationName}" saved.`, 'success');
            setEditingFormation(null);
        } catch(e) {
            setSyncState('offline');
            showToast('Error saving formation.', 'error');
        }
    };
    
    const handleDeleteFormation = async (playType: PlayType, formationName: string) => {
        setSyncState('syncing');
        const key = getFormationsKey(playType);
        if (!key) {
            showToast('Invalid play type for deleting formation.', 'error');
            setSyncState('idle');
            return;
        }

        const baseFormations = playType === PlayType.Offense ? DEFAULT_OFFENSE_FORMATIONS : playType === PlayType.Defense ? DEFAULT_DEFENSE_FORMATIONS : DEFAULT_SPECIAL_TEAMS_FORMATIONS;
        const isDefault = Object.prototype.hasOwnProperty.call(baseFormations, formationName);

        let updateValue;
        if (isDefault) {
            // "Hide" a default formation by setting a null tombstone.
            updateValue = null;
        } else {
            // Permanently delete a custom formation field.
            updateValue = firestore.FieldValue.delete();
        }

        const formationsToSave = {
            [key]: {
                [formationName]: updateValue
            }
        };

        try {
            // Use set with merge: true to apply the delta update to Firestore.
            await saveUserSettingsToFirebase(user.uid, { formations: formationsToSave });
            setSyncState('synced');
            showToast(`Formation "${formationName}" deleted.`, 'success');
            setEditingFormation(null);
        } catch(e) {
            setSyncState('offline');
            showToast('Error deleting formation.', 'error');
            console.error("Delete formation error:", e);
        }
    };

    const handleDuplicateFormation = useCallback((playType: PlayType, formationNameToCopy: string) => {
        const key = getFormationsKey(playType);
        if (!key) {
            showToast('Invalid play type.', 'error');
            return;
        }
        
        const allFormations = { offense: offenseFormations, defense: defenseFormations, specialTeams: specialTeamsFormations };
        const formationToCopy = allFormations[key][formationNameToCopy];

        if (!formationToCopy) {
            showToast(`Formation "${formationNameToCopy}" not found.`, 'error');
            return;
        }

        let newName = `${formationNameToCopy} (Copy)`;
        let counter = 2;
        while (allFormations[key][newName]) {
            newName = `${formationNameToCopy} (Copy ${counter})`;
            counter++;
        }
        
        const newFormation: Formation = deepCopy(formationToCopy);

        handleSaveFormation(playType, newName, newFormation);
    }, [offenseFormations, defenseFormations, specialTeamsFormations, handleSaveFormation, showToast]);
    
    const handleImport = async (rosterUpdates: ParsedRosterUpdate[], formationUpdates: ParsedFormation[], opponentUpdates: ParsedOpponentUpdate[]) => {
        setSyncState('syncing');
        try {
            const batch = db.batch();
            const playerMapByJersey: Map<number, Player> = new Map();
            let currentPlayers = players;
    
            let globallyAddedPlayers: Player[] = [];
            if (rosterUpdates.length > 0) {
                const updatedPlayerMap: Map<number, Player> = new Map(players.map(p => [p.jerseyNumber, p]));
                for (const update of rosterUpdates) {
                    if (updatedPlayerMap.has(update.jerseyNumber)) {
                        const existingPlayer = updatedPlayerMap.get(update.jerseyNumber)!;
                        const updatedPlayer = Object.assign({}, existingPlayer, { 
                            status: (update.week === selectedWeek) ? update.status : existingPlayer.status, 
                            name: update.name || existingPlayer.name 
                        }) as Player;
                        updatedPlayerMap.set(update.jerseyNumber, updatedPlayer);
                    } else {
                        const newPlayer: Player = {
                            id: `player-${update.jerseyNumber}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                            jerseyNumber: update.jerseyNumber,
                            name: update.name || `Player ${update.jerseyNumber}`,
                            position: '',
                            status: PlayerStatus.Playing,
                            offensePlayCount: 0,
                            defensePlayCount: 0,
                            specialTeamsPlayCount: 0,
                            timeOnField: 0,
                            imageUrl: DEFAULT_PLAYER_IMAGE
                        };
                        updatedPlayerMap.set(update.jerseyNumber, newPlayer);
                        globallyAddedPlayers.push({ ...newPlayer });
                    }
                }
                currentPlayers = Array.from(updatedPlayerMap.values());
            }
            currentPlayers.forEach(p => playerMapByJersey.set(p.jerseyNumber, p));
    
            if (rosterUpdates.length > 0) {
                for (const week of seasonWeeks) {
                    const weekDocRef = db.collection('users').doc(user.uid).collection('weeks').doc(week);
                    const doc = await weekDocRef.get();
                    let weekPlayers: Player[] = [];

                    if (doc.exists) {
                        const existingWeekPlayers = doc.data()?.players as Player[] || [];
                        const weekPlayerMap = new Map(existingWeekPlayers.map(p => [p.jerseyNumber, p]));

                        globallyAddedPlayers.forEach(np => {
                            if (!weekPlayerMap.has(np.jerseyNumber)) {
                                weekPlayerMap.set(np.jerseyNumber, { ...np, status: PlayerStatus.Playing });
                            }
                        });
                        
                        weekPlayers = Array.from(weekPlayerMap.values()).map(p => {
                            const update = rosterUpdates.find(u => u.week === week && u.jerseyNumber === p.jerseyNumber);
                            if (update) {
                                return { ...p, status: update.status, name: update.name || p.name };
                            }
                            const otherWeekUpdate = rosterUpdates.find(u => u.jerseyNumber === p.jerseyNumber && u.name);
                            if (otherWeekUpdate && otherWeekUpdate.name) {
                                return { ...p, name: otherWeekUpdate.name };
                            }
                            return p;
                        });
                    } else {
                        weekPlayers = currentPlayers.map(p => {
                            const update = rosterUpdates.find(u => u.week === week && u.jerseyNumber === p.jerseyNumber);
                            if (update) {
                                return { ...p, status: update.status, name: update.name || p.name };
                            }
                            return { ...p, status: PlayerStatus.Playing };
                        });
                    }
                    
                    batch.set(weekDocRef, { players: weekPlayers }, { merge: true });

                    if (week === selectedWeek) {
                        setPlayers(weekPlayers);
                    }
                }
                
                // ALSO update the profile-level roster!
                batch.set(db.collection('users').doc(user.uid), { roster: currentPlayers }, { merge: true });
            }
    
            // Process formation updates using the up-to-date player map
            if (formationUpdates.length > 0) {
                const formationsToUpdate = {
                    offense: { ...userOffenseFormations },
                    defense: { ...userDefenseFormations },
                    specialTeams: { ...userSpecialTeamsFormations }
                };

                formationUpdates.forEach(update => {
                    const key = getFormationsKey(update.playType);
                    if (key) {
                        const formationData = { ...update.formation };
                        if (update.presetPlayerJerseys) {
                            formationData.presetPlayerIds = (update.presetPlayerJerseys || []).map(jersey => playerMapByJersey.get(jersey)?.id || null);
                        }
                        formationsToUpdate[key][update.formationName] = formationData;
                    }
                });
                batch.set(db.collection('users').doc(user.uid), { formations: formationsToUpdate }, { merge: true });
            }
    
            // Process opponent updates
            if (opponentUpdates.length > 0) {
                const scheduleUpdate = { ...opponentNames };
                opponentUpdates.forEach(update => {
                    scheduleUpdate[update.week] = update.opponentName;
                });
                batch.set(db.collection('users').doc(user.uid), { schedule: { opponents: scheduleUpdate } }, { merge: true });
            }
    
            await batch.commit();
            setSyncState('synced');
            setIsImportModalOpen(false);
            showToast('Import successful!', 'success');
        } catch(error) {
            setSyncState('offline');
            console.error("Import error: ", error);
            showToast('Import failed.', 'error');
        }
    };

    const handleExportJson = () => {
        const gameState = { players: players, playHistory, ourScore, opponentScore, currentQuarter, gameTime };
        const serializableState = JSON.stringify(Object.assign({}, gameState, { playHistory: (gameState.playHistory || []).map(p => Object.assign({}, p, { playerIds: Array.from(p.playerIds) })) }), null, 2);
        const blob = new Blob([serializableState], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `game-data-${selectedWeek}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setIsReportsModalOpen(false);
    };

    const handleTriggerImport = useCallback((initialTab: 'season' | 'playbook' = 'season') => {
        setInitialImportTab(initialTab);
        setIsImportModalOpen(true);
    }, []);
    
    const handleExportPdf = async () => {
        setIsExportingPdf(true);
        try {
            const jsPDF = await loadJsPdf();
            const doc: any = new jsPDF();
    
            const opponentName = opponentNames[selectedWeek] || 'Opponent';
            const totalPlays = playHistory.length;
    
            // ---- PAGE 1: HEADER & PLAYER STATS ----
            doc.setFontSize(18);
            doc.text(`Game Report: ${teamName} vs ${opponentName}`, 14, 22);
            doc.setFontSize(12);
            doc.text(`Week: ${selectedWeek}`, 14, 30);
            doc.text(`Final Score: ${teamName} ${ourScore} - ${opponentName} ${opponentScore}`, 14, 36);
    
            doc.setFontSize(14);
            doc.text('Player Statistics', 14, 50);
            const playerTableHead = [['#', 'Name', 'Off', 'Def', 'ST', 'Total', 'Time', 'Part. %']];
            const playerTableBody = players
                .sort((a, b) => (b.offensePlayCount + b.defensePlayCount + b.specialTeamsPlayCount) - (a.offensePlayCount + a.defensePlayCount + a.specialTeamsPlayCount))
                .map(p => {
                    const total = p.offensePlayCount + p.defensePlayCount + p.specialTeamsPlayCount;
                    const participation = totalPlays > 0 ? Math.round((total / totalPlays) * 100) : 0;
                    return [p.jerseyNumber, p.name, p.offensePlayCount, p.defensePlayCount, p.specialTeamsPlayCount, total, formatTime(p.timeOnField), `${participation}%`];
                });
    
            doc.autoTable({ startY: 55, head: playerTableHead, body: playerTableBody, theme: 'grid' });
    
            // ---- PAGE 2: TEAM & FORMATION STATS ----
            doc.addPage();
            doc.setFontSize(14);
            doc.text('Team Comparison', 14, 20);
            const formatEfficiency = (c: number, a: number) => a === 0 ? '0/0 (0%)' : `${c}/${a} (${Math.round((c/a)*100)}%)`;
            const teamTableBody = [
                ['First Downs', ourStats.firstDowns, opponentStats.firstDowns],
                ['Total Yards', ourStats.totalYards, opponentStats.totalYards],
                ['3rd Down Eff.', formatEfficiency(ourStats.thirdDownConversions, ourStats.thirdDownAttempts), formatEfficiency(opponentStats.thirdDownConversions, opponentStats.thirdDownAttempts)],
                ['4th Down Eff.', formatEfficiency(ourStats.fourthDownConversions, ourStats.fourthDownAttempts), formatEfficiency(opponentStats.fourthDownConversions, opponentStats.fourthDownAttempts)],
                ['Turnovers', ourStats.turnovers, opponentStats.turnovers],
                ['Penalties / Yds', `${ourStats.penalties} / ${ourStats.penaltyYards}`, `${opponentStats.penalties} / ${opponentStats.penaltyYards}`],
                ['Time of Poss.', formatTime(ourStats.timeOfPossession), formatTime(opponentStats.timeOfPossession)],
            ];
            doc.autoTable({ startY: 25, head: [['Statistic', teamName, opponentName]], body: teamTableBody, theme: 'grid' });
            let lastY = doc.lastAutoTable.finalY;
    
            if (gameSummaryData && Object.keys(gameSummaryData.formationStats).length > 0) {
                doc.setFontSize(14);
                doc.text('Formation Efficiency', 14, lastY + 15);
                const formationTableBody = Object.entries(gameSummaryData.formationStats)
                    .sort(([, a], [, b]) => (b as FormationStats).playCount - (a as FormationStats).playCount)
                    .map(([name, stats]) => {
                        const typedStats = stats as FormationStats;
                        const successRate = typedStats.playCount > 0 ? `${Math.round((typedStats.positivePlays / typedStats.playCount) * 100)}%` : '0%';
                        return [name, typedStats.playCount, typedStats.totalYards, successRate];
                    });
                doc.autoTable({ startY: lastY + 20, head: [['Formation', 'Plays', 'Total Yds', 'Success Rate']], body: formationTableBody, theme: 'grid' });
            }
    
            // ---- PAGE 3+: ACTION LOG ----
            const allDrives = calculateDrives(playHistory);
            if (allDrives.length > 0) {
                doc.addPage();
                doc.setFontSize(14);
                doc.text('Action Log - Drives', 14, 20);
                let driveLastY = 25;
                allDrives.forEach(drive => {
                    const summaryText = `Drive #${drive.driveNumber}: ${drive.summary.playCount} plays, ${drive.summary.yards > 0 ? '+' : ''}${drive.summary.yards} yds, ${drive.summary.timeOfPossession} TOP - Result: ${drive.summary.result}`;
                    if (driveLastY > 270) { doc.addPage(); driveLastY = 20; }
                    doc.setFontSize(12);
                    doc.setFont(undefined, 'bold');
                    doc.text(summaryText, 14, driveLastY);
                    doc.setFont(undefined, 'normal');
                    driveLastY += 7;
    
                    const drivePlayBody = drive.plays.map(({ play, originalIndex }) => {
                        const los = play.startYardLine ? (play.startYardLine > 50 ? `OPP ${100 - play.startYardLine}` : `OWN ${play.startYardLine}`) : '-';
                        return [originalIndex + 1, play.down ? getOrdinal(play.down) : '-', los, play.playResult || '-', play.yardsGained ?? 0];
                    });
                    doc.autoTable({ startY: driveLastY, head: [['#', 'Down', 'LOS', 'Result', 'Yds']], body: drivePlayBody, theme: 'striped', headStyles: { fillColor: [100, 100, 100] }, didDrawPage: (data: any) => { driveLastY = data.cursor.y + 10; } });
                    driveLastY = doc.lastAutoTable.finalY + 10;
                });
            }
    
            // ---- FINAL PAGE: AI SUMMARY ----
            if (aiSummary) {
                doc.addPage();
                doc.setFontSize(18);
                doc.text('AI Tactical Breakdown', 14, 22);
                let currentY = 30;
                const addSection = (title: string, content: string) => {
                    if (currentY > 260) { doc.addPage(); currentY = 20; }
                    doc.setFontSize(14); doc.setFont(undefined, 'bold');
                    doc.text(title, 14, currentY); currentY += 7;
                    doc.setFontSize(10); doc.setFont(undefined, 'normal');
                    const textLines = doc.splitTextToSize(content.replace(/\*\*/g, '').replace(/(\d+\.)/g, '\n$1'), doc.internal.pageSize.getWidth() - 28);
                    doc.text(textLines, 14, currentY);
                    currentY += textLines.length * 4 + 5;
                };
    
                addSection('Game Breakdown', aiSummary.gameBreakdown);
                addSection('Things to Work On', aiSummary.thingsToWorkOn);
                addSection('Formation Analysis', aiSummary.formationAnalysis);
                addSection('Player Highlights', aiSummary.playerHighlights);
            }
    
            doc.save(`Game_Report_${teamName}_vs_${opponentName}_${selectedWeek}.pdf`);
            showToast('PDF report generated.', 'success');
        } catch (err) {
            console.error("PDF export error:", err);
            showToast('Failed to generate PDF report.', 'error');
        } finally {
            setIsExportingPdf(false);
            setIsReportsModalOpen(false);
        }
    };

    const getFormationsForEditModal = useCallback((playType: PlayType, currentFormations: FormationCollection): FormationCollection => {
        const baseFormations = playType === 'Offense' ? DEFAULT_OFFENSE_FORMATIONS : playType === 'Defense' ? DEFAULT_DEFENSE_FORMATIONS : DEFAULT_SPECIAL_TEAMS_FORMATIONS;
        return { ...baseFormations, ...currentFormations };
    }, []);

    const handleSetFormationAsDefault = async (playType: PlayType, formationName: string) => {
        if (!currentLineups[formationName]) {
            showToast("No lineup set for this formation.", 'error');
            return;
        }
        setSyncState('syncing');
        const key = getFormationsKey(playType);
        if (!key) {
            showToast('Invalid play type for setting default.', 'error');
            setSyncState('idle');
            return;
        }

        const userFormationsArray = { offense: userOffenseFormations, defense: userDefenseFormations, specialTeams: userSpecialTeamsFormations };
        const defaultFormationsArray = { offense: DEFAULT_OFFENSE_FORMATIONS, defense: DEFAULT_DEFENSE_FORMATIONS, specialTeams: DEFAULT_SPECIAL_TEAMS_FORMATIONS };

        let userFormationSet = deepCopy(userFormationsArray[key]);
        let targetFormation = userFormationSet[formationName];

        if (!targetFormation) {
             const defaultSet = defaultFormationsArray[key];
             if (defaultSet && defaultSet[formationName]) {
                 targetFormation = deepCopy(defaultSet[formationName]);
             }
        }

        if (!targetFormation) {
            showToast("Formation not found.", 'error');
            setSyncState('idle');
            return;
        }

        targetFormation.presetPlayerIds = currentLineups[formationName];
        userFormationSet[formationName] = targetFormation;

        const formationsToSave = {
            offense: key === 'offense' ? userFormationSet : userOffenseFormations,
            defense: key === 'defense' ? userFormationSet : userDefenseFormations,
            specialTeams: key === 'specialTeams' ? userFormationSet : userSpecialTeamsFormations,
        };

        try {
            await saveUserSettingsToFirebase(user.uid, { formations: formationsToSave });
            setSyncState('synced');
            showToast(`Lineup saved as default for "${formationName}".`, 'success');
        } catch(e) {
            setSyncState('offline');
            showToast('Error saving default lineup.', 'error');
        }
    };

    const handleUpdateDepthChart = useCallback(async (group: string, playerIds: string[]) => {
        const newChart = Object.assign({}, depthChart);
        newChart[group] = playerIds;
        setDepthChart(newChart);
        if (selectedWeek) weekHasOwnDepthChartRef.current = true;
        
        if (user?.uid) {
            try {
                if (selectedWeek) {
                    await saveGameStateToFirebase(user.uid, selectedWeek, { depthChart: newChart });
                }
                await saveUserSettingsToFirebase(user.uid, { depthChart: newChart });
            } catch (e) {
                console.error("Failed to save depth chart manually", e);
            }
        }
    }, [depthChart, user, selectedWeek]);
    
    const handleSetPlayerAsStarter = useCallback((playerId: string) => {
        const player = players.find(p => p.id === playerId);
        if (!player || !player.position) {
            showToast('Player has no assigned positions.', 'error');
            return;
        }
    
        const playerPositions = player.position.split(',').map(p => p.trim().toUpperCase());
        const newDepthChart: Record<string, string[]> = deepCopy(depthChart);
    
        const allDisplayGroups: Record<string, string[]> = { ...OFFENSE_DISPLAY_GROUPS, ...DEFENSE_DISPLAY_GROUPS, ...ST_DISPLAY_GROUPS };
    
        const positionToGroupMap: { [key: string]: string } = {};
        for (const group in allDisplayGroups) {
            for (const pos of allDisplayGroups[group]) {
                positionToGroupMap[pos] = group;
            }
        }
    
        const relevantGroups = new Set<string>();
        playerPositions.forEach(pos => {
            const group = positionToGroupMap[pos];
            if (group) {
                relevantGroups.add(group);
            }
        });
    
        if (relevantGroups.size === 0) {
            showToast(`${getLastName(player.name)} is not in any depth chart groups.`, 'info');
            return;
        }
    
        relevantGroups.forEach(groupName => {
            let groupOrder = (newDepthChart[groupName] || []).slice();
            
            if (groupOrder.length === 0) {
                const positionsInGroup = allDisplayGroups[groupName];
                const availablePlayers = players.filter(p => p.position && p.position.split(',').map(x => x.trim().toUpperCase()).some(playerPos => positionsInGroup.includes(playerPos)));
                groupOrder = availablePlayers.map(p => p.id);
            }

            const currentIndex = groupOrder.indexOf(playerId);
            if (currentIndex > 0) {
                groupOrder.splice(currentIndex, 1);
                groupOrder.unshift(playerId);
            } else if (currentIndex === -1) {
                groupOrder.unshift(playerId);
            }
            
            newDepthChart[groupName] = groupOrder;
        });
    
        setDepthChart(newDepthChart);
        if (user?.uid) {
            if (selectedWeek) {
                saveGameStateToFirebase(user.uid, selectedWeek, { depthChart: newDepthChart }).catch(console.error);
            }
            saveUserSettingsToFirebase(user.uid, { depthChart: newDepthChart }).catch(console.error);
        }
        showToast(`${getLastName(player.name)} set as starter in relevant positions.`, 'success');
    }, [players, depthChart, showToast, user, selectedWeek]);
    
    const handleAddNewEvent = useCallback(() => {
        // LOG-03: never reuse an id (the old `WK{count+1}` collided after a delete).
        const knownIds = new Set<string>([...seasonWeeks, ...Object.keys(opponentNames), ...Object.keys(weekDates), ...Object.keys(weekResults)]);
        const newWeekId = nextWeekId(knownIds);
        setEditingEventWeek(`NEW_${newWeekId}`);
        setIsAddEventModalOpen(true);
    }, [seasonWeeks, opponentNames, weekDates, weekResults]);

    const handleEditEvent = useCallback((week: string) => {
        setEditingEventWeek(week);
        setIsAddEventModalOpen(true);
    }, []);

    const handleSaveEvent = useCallback(async (data: { week: string, isNew: boolean, opponentName: string, opponentCity: string, homeAway: 'Home' | 'Away' | 'OPP', date: string }) => {
        setSyncState('syncing');
        const { isNew, opponentName, opponentCity, homeAway, date } = data;
        let { week } = data;
        if (isNew) {
            // LOG-03: make sure the id is not used by an existing game, including week docs or plays
            // left behind by older deletes. Offline, the local check (handleAddNewEvent) is used and
            // the event is queued as before. (W1-R-04/05)
            const knownIds = new Set<string>([...seasonWeeks, ...Object.keys(opponentNames), ...Object.keys(weekDates), ...Object.keys(weekResults)]);
            if (knownIds.has(week)) week = nextWeekId(knownIds);
            try {
                for (let attempts = 0; attempts < 20 && !(await isWeekIdUnused(user.uid, week)); attempts++) {
                    knownIds.add(week);
                    week = nextWeekId(knownIds);
                }
            } catch (error) {
                console.warn('Could not verify week id online; using the local check.', error);
            }
        }
    
        const newWeeksRaw = isNew ? seasonWeeks.concat([week]) : seasonWeeks.slice();
        const newDates = Object.assign({}, weekDates, { [week]: date });

        // Sort the weeks array based on the new dates object to ensure chronological order
        const sortedWeeks = newWeeksRaw.sort((a, b) => {
            const dateA = new Date(newDates[a] || 0).getTime();
            const dateB = new Date(newDates[b] || 0).getTime();
            return dateA - dateB;
        });

        const newSchedule = {
            weeks: sortedWeeks,
            opponents: Object.assign({}, opponentNames, { [week]: opponentName }),
            cities: Object.assign({}, opponentCities, { [week]: opponentCity }),
            homeAway: Object.assign({}, homeAwayStatus, { [week]: homeAway }),
            dates: newDates,
            results: Object.assign({}, weekResults, { [week]: weekResults[week] || null })
        };
    
        try {
            await saveSchedule(user.uid, newSchedule);
            if (isNew) {
                // When creating a new week document, initialize it with players but also other essential blank fields.
                const newWeekData = {
                    ...BLANK_WEEK_DATA,
                    players,
                    depthChart,
                };
                await saveGameStateToFirebase(user.uid, week, newWeekData);
            }
            setSyncState('synced');
            showToast(`Event for ${week} saved successfully.`, 'success');
            setIsAddEventModalOpen(false);
            setEditingEventWeek(null);
        } catch (error) {
            console.error('Error saving event:', error);
            setSyncState('offline');
            showToast('Failed to save event.', 'error');
        }
    }, [user, seasonWeeks, opponentNames, opponentCities, homeAwayStatus, weekDates, weekResults, players, showToast]);

    const handleDeleteEvent = useCallback(async (week: string) => {
        if (window.confirm(`Are you sure you want to permanently delete the event for ${week}? This action cannot be undone.`)) {
            setSyncState('syncing');

            const newSchedule = { weeks: seasonWeeks.filter(w => w !== week) };
            
            try {
                // LOG-06: delete the plays too (deleting the doc alone left them behind), then remove the
                // week's keys from every schedule map (a merge write kept the old result counting).
                cancelPendingSave(week); // a queued save must not recreate the deleted week (W1-R-02)
                await deleteWeekCompletely(user.uid, week);
                await removeWeekFromSchedule(user.uid, week, newSchedule.weeks);

                setSyncState('synced');
                showToast(`Event for ${week} deleted.`, 'success');
                setIsAddEventModalOpen(false);
                setEditingEventWeek(null);
                
                // If the deleted week was the selected one, switch to another one
                if (selectedWeek === week) {
                    const newSelectedWeek = newSchedule.weeks.length > 0 ? newSchedule.weeks[0] : '';
                    setSelectedWeek(newSelectedWeek);
                }
            } catch (error) {
                console.error("Error deleting event:", error);
                setSyncState('offline');
                showToast('Failed to delete event.', 'error');
            }
        }
    }, [user, seasonWeeks, selectedWeek, showToast, cancelPendingSave]);

    const handleSignOut = useCallback(async () => {
        setIsSigningOut(true);
        // LOG-04: write the last few seconds of edits before signing out (at most 3 s). W1-R-08
        if (pendingSaveRef.current) {
            await Promise.race([runPendingSave(), new Promise(resolve => setTimeout(resolve, 3000))]);
        }
        try {
            await signOut();
            window.location.reload();
            // onAuthStateChanged in App.tsx will handle redirecting.
        } catch (error) {
            console.error("Sign out error:", error);
            showToast("Could not sign out. Please try again.", 'error');
            setIsSigningOut(false);
        }
    }, [showToast, runPendingSave]);

    const handleClearCacheAndSignOut = useCallback(async () => {
        if (window.confirm('Are you sure you want to clear local cache and sign out? This will reload the application and require you to sign in again.')) {
            setIsSigningOut(true);
            try {
                if ('serviceWorker' in navigator) {
                    const registrations = await navigator.serviceWorker.getRegistrations();
                    for (const registration of registrations) {
                        await registration.unregister();
                    }
                }
                const keys = await window.caches.keys();
                await Promise.all(keys.map(key => window.caches.delete(key)));
                await signOut();
                window.location.reload();
            } catch (error) {
                console.error("Error during cache clear and sign out:", error);
                showToast("An error occurred during cleanup.", 'error');
                setIsSigningOut(false);
            }
        }
    }, [showToast]);

    const handleCheckForUpdate = useCallback(async () => {
        if (!('serviceWorker' in navigator)) {
            showToast('Updates are not supported in this browser.', 'error');
            return;
        }

        setIsCheckingForUpdate(true);
        showToast('Checking for updates...', 'info');

        try {
            const registration = await navigator.serviceWorker.getRegistration();
            if (!registration) {
                showToast('Could not find app registration.', 'error');
                setIsCheckingForUpdate(false);
                return;
            }

            // This tells the browser to check the server for a new version of the sw.js file.
            await registration.update();

            // The update process happens in the background. If a new worker is found,
            // it will be in the `installing` state.
            if (registration.installing) {
                // There's a new version being installed. We can listen for it to be ready.
                registration.installing.onstatechange = () => {
                    if (registration.waiting) {
                        // A new worker is installed and waiting to take control.
                        if (window.confirm('A new version is available! Reload to update?')) {
                            // Send a message to the waiting service worker to activate immediately.
                            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
                            // The page will reload once the new service worker has taken control.
                        }
                    }
                };
            } else if (registration.waiting) {
                 // A new worker is already installed and waiting.
                if (window.confirm('A new version is ready! Reload to update?')) {
                    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
                }
            } else {
                // No new version was found on the server.
                showToast('Application is up to date.', 'success');
            }

            let refreshing = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (!refreshing) {
                    window.location.reload();
                    refreshing = true;
                }
            });

        } catch (error) {
            console.error('Error during update check:', error);
            showToast('Error checking for updates.', 'error');
        } finally {
            // Let the user know the check is complete if no update was found.
            // The callbacks above handle the "update found" case.
            setTimeout(() => setIsCheckingForUpdate(false), 1000);
        }
    }, [showToast]);

    const handleResetAllFormations = async () => {
        if (window.confirm('Are you sure you want to delete ALL custom formations? This action cannot be undone and will restore the default playbook.')) {
            setIsResettingFormations(true);
            setSyncState('syncing');
            try {
                // Setting to empty objects will clear all user-defined formations from the DB.
                // The listener will then pick this up and the state will re-merge with just the defaults.
                await saveUserSettingsToFirebase(user.uid, { 
                    formations: {
                        offense: {},
                        defense: {},
                        specialTeams: {}
                    }
                });
                setSyncState('synced');
                showToast('All custom formations have been reset.', 'success');
            } catch (error) {
                console.error("Error resetting formations:", error);
                setSyncState('offline');
                showToast('Failed to reset formations.', 'error');
            } finally {
                setIsResettingFormations(false);
            }
        }
    };

    // *******************************************************************
    // ** PRESENTATION DATA GENERATION
    // *******************************************************************
    const handleUnloadDemoData = useCallback(async () => {
        if (!window.confirm("This will permanently delete all game data, schedule, and rosters for all weeks. Are you sure you want to unload the presentation data?")) {
            return;
        }

        setIsGeneratingDemo(true);
        try {
            cancelPendingSave(); // W1-R-02
            // LOG-06: delete each week with its plays (doc-only deletes orphaned them), then replace the
            // whole schedule (a merge write kept every old key).
            // In parallel, a few at a time (W1-R-10)
            for (let i = 0; i < seasonWeeks.length; i += 4) {
                await Promise.all(seasonWeeks.slice(i, i + 4).map(w => deleteWeekCompletely(user!.uid, w)));
            }

            const userDocRef = db.collection('users').doc(user!.uid);
            await userDocRef.update({
                schedule: {
                    weeks: [],
                    opponents: {},
                    dates: {},
                    homeAway: {},
                    results: {}
                }
            });

            showToast('Presentation data unloaded successfully!', 'success');
            setIsSettingsModalOpen(false); 

            if (selectedWeek) {
                setSelectedWeek('');
            }

        } catch (error) {
            console.error("Error unloading presentation data:", error);
            showToast('Failed to unload presentation data.', 'error');
        } finally {
            setIsGeneratingDemo(false);
        }
    }, [user, seasonWeeks, showToast, setIsSettingsModalOpen, selectedWeek, cancelPendingSave]);

    const handleLoadDemoData = useCallback(async () => {
        if (!window.confirm("This will overwrite game data for all weeks and replace the roster for ALL weeks with a new set of 45 randomized players. This is intended for presentation purposes. Are you sure you want to continue?")) {
            return;
        }

        setIsGeneratingDemo(true);
        try {
            const { generateDemoRoster, generateDemoPlayLog } = await import('../demo-data');
            const demoRoster = generateDemoRoster();
            
            const divisions = Object.values(AgeDivision);
            const targetWeeks: string[] = [];
            for (const div of divisions) {
                for (let i = 1; i <= 6; i++) {
                    targetWeeks.push(`${div}-WK${i}`);
                }
            }
            
            cancelPendingSave(); // W1-R-02
            // LOG-06: remove old weeks together with their plays, and clear the plays of the demo weeks
            // being rewritten (otherwise a second load showed two games' worth of plays).
            const cleanup: Array<() => Promise<void>> = [
                ...seasonWeeks.filter(w => !targetWeeks.includes(w)).map(w => () => deleteWeekCompletely(user!.uid, w)),
                ...targetWeeks.map(w => () => deleteAllPlaysForWeek(user!.uid, w)),
            ];
            for (let i = 0; i < cleanup.length; i += 4) {
                await Promise.all(cleanup.slice(i, i + 4).map(fn => fn())); // a few at a time (W1-R-10)
            }

            const batch = db.batch();
            
            const opponentsRecord: Record<string, string> = {};

            // Apply new roster and simulated game data to ALL weeks
            for (let i = 0; i < targetWeeks.length; i++) {
                const weekId = targetWeeks[i];
                // Get the division from the weekId to give realistic opponent names
                const div = weekId.split('-')[0];
                const weekNum = weekId.split('-WK')[1];
                
                const demoGameData = generateDemoPlayLog(demoRoster, { offense: offenseFormations, defense: defenseFormations, specialTeams: specialTeamsFormations });
                const oppName = `Demo Opponent ${div}-${weekNum}`;
                opponentsRecord[weekId] = oppName;
                
                const weekDocRef = db.collection('users').doc(user!.uid).collection('weeks').doc(weekId);
                batch.set(weekDocRef, { 
                    players: demoRoster,
                    ...demoGameData,
                    opponentName: oppName
                }, { merge: true });
            }

            // Also update the schedule object on the main user doc for consistency
            const newDates: Record<string, string> = {};
            const newHomeAway: Record<string, 'Home' | 'Away'> = {};
            const baseDate = new Date();
            
            for (let i = 0; i < targetWeeks.length; i++) {
                const weekId = targetWeeks[i];
                const gameDate = new Date(baseDate);
                gameDate.setDate(baseDate.getDate() + i * 7); // Schedule one game per week
                // Local date (toISOString is UTC and was a day off for evening loads in the US). LOG-25
                newDates[weekId] = `${gameDate.getFullYear()}-${String(gameDate.getMonth() + 1).padStart(2, '0')}-${String(gameDate.getDate()).padStart(2, '0')}`;
                newHomeAway[weekId] = (i % 2 === 0) ? 'Home' : 'Away';
            }

            const userDocRef = db.collection('users').doc(user!.uid);
            // Replace the whole schedule (update, not merge) so no old keys survive. LOG-06
            batch.update(userDocRef, {
                schedule: {
                    weeks: targetWeeks,
                    opponents: opponentsRecord,
                    dates: newDates,
                    homeAway: newHomeAway,
                    results: {} // Clear old results
                }
            });

            await batch.commit();

            showToast('Presentation data loaded for all age divisions!', 'success');
            setIsSettingsModalOpen(false); // Close the settings modal

            if (!targetWeeks.includes(selectedWeek)) {
                setSelectedWeek(targetWeeks[0]);
            }

        } catch (error) {
            console.error("Error loading presentation data:", error);
            showToast('Failed to load presentation data. See console for details.', 'error');
        } finally {
            setIsGeneratingDemo(false);
        }
    }, [user, seasonWeeks, showToast, offenseFormations, defenseFormations, specialTeamsFormations, setIsSettingsModalOpen, cancelPendingSave]);


    return (
        <GameStateContext.Provider value={{
            isResettingFormations,
            handleResetAllFormations,
            isCheckingForUpdate,
            handleCheckForUpdate,
            isGeneratingDemo,
            handleLoadDemoData,
            handleUnloadDemoData,
            user,
            syncState,
            selectedWeek,
            seasonWeeks,
            players: playersWithStats,
            playHistory,
            undoStack,
            redoStack,
            currentLineups,
            offenseFormations,
            defenseFormations,
            specialTeamsFormations,
            depthChart,
            activeTab,
            playbookTab,
            selectedFormationName,
            animationClass,
            isSummaryModalOpen,
            setIsSummaryModalOpen,
            isReportsModalOpen,
            setIsReportsModalOpen,
            isExportingPdf,
            gameSummaryData,
            isQuarterSummaryModalOpen,
            quarterSummaryData,
            quarterPlaysForSummary,
            isImportModalOpen,
            setIsImportModalOpen,
            initialImportTab,
            isSettingsModalOpen,
            setIsSettingsModalOpen,
            isAddEventModalOpen,
            setIsAddEventModalOpen,
            isAddPlayerModalOpen,
            setIsAddPlayerModalOpen,
            editingPlayer,
            setEditingPlayer,
            editingPlayIndex,
            setEditingPlayIndex,
            editingFormation,
            setEditingFormation,
            editingEventWeek,
            setEditingEventWeek,
            isPlayDetailsModalOpen,
            tempPlayData,
            theme,
            toast,
            isWeekLoading,
            fieldLogoUrl,
            isWeekSelectorModalOpen,
            setIsWeekSelectorModalOpen,
            navBarPosition,
            opponentNames,
            opponentCities,
            homeAwayStatus,
            weekDates,
            weekResults,
            ourScore,
            opponentScore,
            currentQuarter,
            gameTime,
            isClockRunning,
            homeTimeouts,
            awayTimeouts,
            possession,
            homeStatus,
            insertionIndex,
            scrollToPlayIndex,
            ourStats,
            opponentStats,
            nextPlayState,
            suggestedPlayState,
            isCoinTossModalOpen,
            setIsCoinTossModalOpen,
            isFourthDownModalOpen,
            setIsFourthDownModalOpen,
            showWalkthrough,
            setShowWalkthrough,
            handleCompleteWalkthrough,
            aiSummary,
            seasonRecord,
            customIconSheet,
            defaultIconSheet,
            handleSaveCustomIconSheet,
            setAiSummary,
            setScrollToPlayIndex,
            handleInitiateInsert,
            handleCancelInsert,
            handleThemeChange,
            showToast,
            handleNavBarPositionChange,
            mainPaddingClass,
            handleWeekChange,
            handleResetWeek,
            handleFourthDownDecision,
            handleStartGameFromCoinToss,
            handleUndo,
            handleRedo,
            handleTabChange,
            handleToggleClock,
            handleScoreChange,
            handleGameTimeChange,
            handlePossessionChange,
            handleUseTimeout,
            lastPlay,
            downAndDistance,
            handleLineupConfirm,
            handleUpdateLineup,
            handleSavePlayDetails,
            handleOpenReportsModal,
            handleImportGame,
            handleClosePlayDetails,
            handleUpdatePlayer,
            handleDeletePlayer,
            handleEditPlay,
            handleSaveEditedPlay,
            handleDeletePlay,
            handleReorderPlay,
            handleEditFormation,
            handleCreateFormation,
            handleSaveFormation,
            handleDuplicateFormation,
            handleDeleteFormation,
            handleImport,
            handleSaveFieldLogo,
            handleExportJson,
            handleTriggerImport,
            handleExportPdf,
            startNextQuarter,
            handleQuarterEnd,
            getFormationsForEditModal,
            scoreboardProps: { gameTime, isClockRunning, onToggleClock: handleToggleClock, ourScore, opponentScore, onScoreChange: handleScoreChange, currentQuarter, homeStatus, homeTimeouts, awayTimeouts, onUseTimeout: (team: 'home' | 'away') => { if (team === 'home') setHomeTimeouts(prev => Math.max(0, prev - 1)); else setAwayTimeouts(prev => Math.max(0, prev - 1)); }, onEndPeriod: () => handleQuarterEnd(currentQuarter), onGameTimeChange: handleGameTimeChange, lastPlay, possession, onPossessionChange: handlePossessionChange, opponentNames, selectedWeek, downAndDistance, isWeekLoading },
            setPlaybookTab,
            setSelectedFormationName,
            handleAddNewEvent,
            handleEditEvent,
            handleSaveEvent,
            handleDeleteEvent,
            teamName,
            teamCity,
            coachName,
            ageDivision,
            handleAgeDivisionChange,
            handleTeamInfoChange,
            handleAddPlayer,
            handleRosterImport,
            handleSetFormationAsDefault,
            handleSetPlayerAsStarter,
            handleUpdateDepthChart,
            customTheme,
            handleCustomThemeChange,
            isSigningOut,
            handleSignOut,
            handleClearCacheAndSignOut,
            handleResetLineupToDefault,
        }}>
            {dbError ? (
                <div className="min-h-screen bg-red-900/50 text-white flex flex-col items-center justify-center p-4 text-center">
                    <h1 className="text-3xl font-bold mb-4">Connection Error</h1>
                    <div className="max-w-xl bg-black/30 p-4 rounded-lg" dangerouslySetInnerHTML={{ __html: parseSimpleMarkdown(dbError) }}></div>
                    <p className="mt-4">Please check your network settings and refresh the page.</p>
                </div>
            ) : children}
        </GameStateContext.Provider>
    );
};