import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import 'firebase/compat/firestore';
import { firebaseConfig } from './firebaseConfig';
import { Player, Play, FormationCollection, StoredGameState, CustomFormations, NavBarPosition, WeekData, SerializablePlay, PlayerStatus } from './types';
import { GAME_DATA, BLANK_WEEK_DATA, DEFAULT_PLAYER_IMAGE, WEEKS } from './constants';
import { DEFAULT_OFFENSE_FORMATIONS, DEFAULT_DEFENSE_FORMATIONS, DEFAULT_SPECIAL_TEAMS_FORMATIONS } from './defaultFormations';
import { removeUndefinedValues } from './utils';

// Initialize Firebase
const app = firebase.initializeApp(firebaseConfig);
export const auth = firebase.auth();

// WORKAROUND: If running inside an iframe (like the AI Studio Preview), 
// browser storage restrictions (blocked third-party cookies) can cause auth network errors
// when using LOCAL or SESSION persistence. We MUST use NONE.
try {
    if (window.self !== window.top) {
        auth.setPersistence(firebase.auth.Auth.Persistence.NONE).catch((e) => {
             console.warn("Auth persistence downgrade failed", e);
        });
    } else {
        auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {
             auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
        });
    }
} catch (e) {
    console.warn("Could not handle auth persistence settings", e);
}

const dbInstance = firebase.firestore();

// WORKAROUND: Force long-polling and disable fetch streams to create the most
// compatible connection for restrictive network environments that might block
// WebSockets or streaming RPCs, leading to timeouts.
try {
    // Forced long-polling is only needed inside the AI Studio preview iframe. Elsewhere the SDK
    // detects it, so normal networks keep the faster streaming connection. HLT-15
    const inIframe = (() => { try { return window.self !== window.top; } catch { return true; } })();
    dbInstance.settings(inIframe
        ? { experimentalForceLongPolling: true }
        : { experimentalAutoDetectLongPolling: true });
} catch (e) {
    console.warn("Could not set Firestore settings. This may be due to another tab being open or persistence being enabled.", e);
}


// NOTE: Offline persistence across sessions has been disabled.
// This is a trade-off to ensure the custom network settings above
// are always applied, which resolves connection timeouts in restrictive network environments.
// The app will still work offline within a single session via Firestore's memory cache.
/*
dbInstance.enablePersistence()
  .catch((err: any) => {
      if (err.code == 'failed-precondition') {
          // Multiple tabs open, persistence can only be enabled
          // in one tab at a time.
          console.warn('Firestore persistence failed: another tab may be open.');
      } else if (err.code == 'unimplemented') {
          // The current browser does not support all of the
          // features required to enable persistence
          console.warn('Firestore persistence is not supported in this browser.');
      }
  });
*/

export const db = dbInstance;
export const firestore = firebase.firestore;

// Firestore collections getter to prevent race conditions on initialization
const usersCollection = () => db.collection('users');
const weekCollection = (userId: string) => usersCollection().doc(userId).collection('weeks');


export const onAuthStateChanged = (callback: (user: any) => void) => {
    return auth.onAuthStateChanged(callback);
};

export const signIn = (email: string, password: string) => {
    return auth.signInWithEmailAndPassword(email, password);
};

export const signUp = (email: string, password: string) => {
    return auth.createUserWithEmailAndPassword(email, password);
};

export const signOut = () => {
    return auth.signOut();
};

export const setUserRoleInDb = (userId: string, role: 'coach' | 'viewer' | 'admin', email: string) => {
    const userDocRef = usersCollection().doc(userId);
    // Initialize the user doc with their role and email
    return userDocRef.set({ role, email, createdAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
};


export const checkUserExists = async (userId: string): Promise<boolean> => {
    const doc = await usersCollection().doc(userId).get();
    // A user "exists" for the app if they have completed the first onboarding step,
    // which is setting their team name. This is more reliable than just doc.exists.
    return doc.exists && !!doc.data()?.teamName;
};

const createTombstoneObject = (defaultCollection: FormationCollection) => {
    const tombstoneCollection: { [key: string]: null } = {};
    for (const key in defaultCollection) {
        if (Object.prototype.hasOwnProperty.call(defaultCollection, key)) {
            tombstoneCollection[key] = null;
        }
    }
    return tombstoneCollection;
};


export const initializeNewUser = (userId: string, teamName: string, coachName: string, email: string, ageGroup: string) => {
    const userDocRef = usersCollection().doc(userId);
    const batch = db.batch();

    const defaultWeeks: string[] = [];
    const defaultSchedule = {
        weeks: defaultWeeks,
        opponents: {},
        homeAway: {},
        dates: {},
        results: {},
    };

    const initialUserData = { 
        email,
        teamName, 
        coachName,
        ageGroup,
        teamCity: '',
        roster: [],
        schedule: defaultSchedule,
        formations: {
            offense: {},
            defense: {},
            specialTeams: {},
        },
        // This merges with the role set in the previous step
    };

    batch.set(userDocRef, removeUndefinedValues(initialUserData), { merge: true });

    // Create a blank document for each week in the new schedule
    defaultWeeks.forEach(weekId => {
        const weekDocRef = userDocRef.collection('weeks').doc(weekId);
        batch.set(weekDocRef, BLANK_WEEK_DATA);
    });
    
    return batch.commit();
};

export const markWalkthroughCompleted = (userId: string) => {
    return usersCollection().doc(userId).set({ walkthroughCompleted: true }, { merge: true });
};

export const isSetupComplete = async (userId: string): Promise<boolean> => {
    const doc = await usersCollection().doc(userId).get();
    return doc.exists && !!doc.data()?.setupCompleted;
};

export const saveInitialRoster = (userId: string, seasonWeeks: string[], players: { jerseyNumber: number; name: string; position: string; }[]) => {
    const batch = db.batch();
    const userDocRef = usersCollection().doc(userId);

    const playersWithIds: Player[] = players.map((p, index) => ({
        ...p,
        id: (index + 1).toString(),
        offensePlayCount: 0,
        defensePlayCount: 0,
        specialTeamsPlayCount: 0,
        status: PlayerStatus.Playing,
        timeOnField: 0,
        imageUrl: DEFAULT_PLAYER_IMAGE,
    }));

    const cleanPlayers = removeUndefinedValues(playersWithIds);

    seasonWeeks.forEach(weekId => {
        const weekDocRef = usersCollection().doc(userId).collection('weeks').doc(weekId);
        batch.set(weekDocRef, { players: cleanPlayers }, { merge: true });
    });

    // Mark the roster setup step as completed and save the master roster for this user.
    batch.set(userDocRef, { 
        roster: cleanPlayers,
        rosterSetupPassed: true 
    }, { merge: true });

    return batch.commit();
};

// ---- Roster sync across weeks (LOG-19) -------------------------------------------
// All four functions run in a transaction (read then write), so two quick edits can't overwrite
// each other, and they never assume a week doc has a `players` array.

/** Add a new player to the profile roster and to every week that already has its own roster. */
export const addPlayerToAllWeeks = async (userId: string, seasonWeeks: string[], newPlayer: Player, openWeek?: string) => {
    const cleanPlayer = removeUndefinedValues(newPlayer);
    const userDocRef = usersCollection().doc(userId);
    try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) throw { code: 'unavailable' };
        return await addPlayerTransaction(userDocRef, seasonWeeks, cleanPlayer);
    } catch (error: any) {
        if (error?.code !== 'unavailable' && error?.code !== 'failed-precondition' && navigator.onLine !== false) throw error;
        // Offline (transactions need the server): queue the add to the team roster and the open week
        // only, so "Add player" still works at the field. Other weeks with their own roster pick the
        // player up when the roster is next saved online; writing to every week would create future
        // weeks with a one-player roster (LOG-19). W2-R-10 / R2-03
        const batch = db.batch();
        batch.set(userDocRef, { roster: firebase.firestore.FieldValue.arrayUnion(cleanPlayer) }, { merge: true });
        if (openWeek) {
            batch.update(userDocRef.collection('weeks').doc(openWeek), { players: firebase.firestore.FieldValue.arrayUnion(cleanPlayer) });
        }
        return batch.commit();
    }
};

const addPlayerTransaction = (userDocRef: any, seasonWeeks: string[], cleanPlayer: Player) => {
    return db.runTransaction(async (tx: any) => {
        const userDoc = await tx.get(userDocRef);
        const weekDocs = await Promise.all(seasonWeeks.map(weekId => tx.get(userDocRef.collection('weeks').doc(weekId))));
        const roster = (userDoc.exists && Array.isArray(userDoc.data()?.roster)) ? userDoc.data().roster as Player[] : [];
        if (!roster.some(p => p.id === cleanPlayer.id)) {
            tx.set(userDocRef, { roster: [...roster, cleanPlayer] }, { merge: true });
        }
        weekDocs.forEach((weekDoc: any) => {
            const players = weekDoc.exists && Array.isArray(weekDoc.data()?.players) ? weekDoc.data().players as Player[] : null;
            // A week without its own roster uses the profile roster when it loads, so it is left alone
            // (writing here used to create a week whose roster was just this one player).
            if (players && players.length > 0 && !players.some(p => p.id === cleanPlayer.id)) {
                tx.set(weekDoc.ref, { players: [...players, cleanPlayer] }, { merge: true });
            }
        });
    });
};

export const updatePlayerInAllWeeks = (userId: string, seasonWeeks: string[], playerId: string, updates: Partial<Player>) => {
    const userDocRef = usersCollection().doc(userId);
    return db.runTransaction(async (tx: any) => {
        const userDoc = await tx.get(userDocRef);
        const weekDocs = await Promise.all(seasonWeeks.map(weekId => tx.get(userDocRef.collection('weeks').doc(weekId))));
        if (userDoc.exists) {
            const roster = (userDoc.data()?.roster as Player[]) || [];
            tx.set(userDocRef, { roster: roster.map(p => p.id === playerId ? Object.assign({}, p, updates) : p) }, { merge: true });
        }
        weekDocs.forEach((weekDoc: any) => {
            const players = weekDoc.exists ? weekDoc.data()?.players as Player[] | undefined : undefined;
            if (Array.isArray(players) && players.some(p => p.id === playerId)) {
                tx.set(weekDoc.ref, { players: players.map(p => p.id === playerId ? Object.assign({}, p, updates) : p) }, { merge: true });
            }
        });
    });
};

/**
 * Roster import: the profile roster becomes the imported list. In each week, existing players keep
 * that week's own status and play counts (the import used to copy this week's statuses, e.g.
 * Injured, and counts into every week); new players are added.
 */
export const updateRosterForAllWeeks = (userId: string, seasonWeeks: string[], newPlayerList: Player[]) => {
    const cleanPlayerList = removeUndefinedValues(newPlayerList) as Player[];
    const userDocRef = usersCollection().doc(userId);
    return db.runTransaction(async (tx: any) => {
        const weekDocs = await Promise.all(seasonWeeks.map(weekId => tx.get(userDocRef.collection('weeks').doc(weekId))));
        tx.set(userDocRef, { roster: cleanPlayerList }, { merge: true });
        weekDocs.forEach((weekDoc: any) => {
            const players = weekDoc.exists ? weekDoc.data()?.players as Player[] | undefined : undefined;
            if (!Array.isArray(players) || players.length === 0) return; // uses the profile roster on load
            const byId = new Map(players.map(p => [p.id, p]));
            const merged = cleanPlayerList.map(np => {
                const wp = byId.get(np.id);
                return wp ? Object.assign({}, np, {
                    status: wp.status,
                    offensePlayCount: wp.offensePlayCount, defensePlayCount: wp.defensePlayCount,
                    specialTeamsPlayCount: wp.specialTeamsPlayCount, timeOnField: wp.timeOnField,
                }) : np;
            });
            tx.set(weekDoc.ref, { players: removeUndefinedValues(merged) }, { merge: true });
        });
    });
};

export const deletePlayerFromAllWeeks = (userId: string, seasonWeeks: string[], playerId: string) => {
    const userDocRef = usersCollection().doc(userId);
    const stripDepth = (chart?: Record<string, string[]>) => {
        const out: Record<string, string[]> = {};
        if (chart) for (const group in chart) out[group] = (chart[group] || []).filter(id => id !== playerId);
        return out;
    };
    return db.runTransaction(async (tx: any) => {
        const userDoc = await tx.get(userDocRef);
        const weekDocs = await Promise.all(seasonWeeks.map(weekId => tx.get(userDocRef.collection('weeks').doc(weekId))));
        if (userDoc.exists) {
            const data = userDoc.data() || {};
            const roster = (data.roster as Player[]) || [];
            const update: Record<string, unknown> = { roster: roster.filter(p => p.id !== playerId) };
            // The global depth chart is cleaned too, or the deleted player came back. LOG-19
            if (data.depthChart) update.depthChart = stripDepth(data.depthChart);
            tx.set(userDocRef, update, { merge: true });
        }
        weekDocs.forEach((weekDoc: any) => {
            if (!weekDoc.exists) return;
            const data = weekDoc.data() || {};
            const currentLineups = data.currentLineups as Record<string, (string | null)[]> | undefined;
            const updatedCurrentLineups: Record<string, (string | null)[]> = {};
            if (currentLineups) {
                for (const formationName in currentLineups) {
                    updatedCurrentLineups[formationName] = (currentLineups[formationName] || []).map(id => id === playerId ? null : id);
                }
            }
            tx.set(weekDoc.ref, {
                players: ((data.players as Player[]) || []).filter(p => p.id !== playerId),
                depthChart: stripDepth(data.depthChart),
                currentLineups: updatedCurrentLineups,
            }, { merge: true });
        });
    });
};


export const getUserSchedule = async (userId: string) => {
    const doc = await usersCollection().doc(userId).get();
    if (doc.exists) {
        return doc.data().schedule;
    }
    return null;
};

export const saveSchedule = (userId: string, schedule: any) => {
    const userDocRef = usersCollection().doc(userId);
    return userDocRef.set({ schedule }, { merge: true });
};


// Real-time listener for game state with subcollection support
export const listenToGameState = (
    userId: string,
    weekId: string,
    callback: (result: { data: StoredGameState | WeekData | null, error?: any, source?: 'week' | 'plays' | 'init' }) => void,
    options: { allowMigration?: boolean } = {}
) => {
    // Only the team owner may run the legacy migration below; viewers listen read-only.
    const allowMigration = options.allowMigration !== false;
    const weekDocRef = weekCollection(userId).doc(weekId);
    
    let currentWeekData: any = null;
    let currentPlaysData: SerializablePlay[] = [];
    let weekLoaded = false;
    let playsLoaded = false;
    let initialTriggerDone = false;

    const maybeTriggerCallback = (source: 'week' | 'plays') => {
        if (weekLoaded && playsLoaded) {
            const currentSource = initialTriggerDone ? source : 'init';
            initialTriggerDone = true;
            if (currentWeekData) {
                // Read-only viewers don't migrate legacy weeks; until the coach opens the week,
                // show the legacy inline playHistory instead of an empty play log.
                const legacyPlays = !allowMigration && currentPlaysData.length === 0 && Array.isArray(currentWeekData.playHistory)
                    ? currentWeekData.playHistory as SerializablePlay[]
                    : null;
                callback({ data: { ...currentWeekData, playHistory: legacyPlays || currentPlaysData } as StoredGameState, source: currentSource });
            } else {
                callback({ data: BLANK_WEEK_DATA, source: currentSource });
            }
        }
    };

    const unsubWeek = weekDocRef.onSnapshot((weekDoc: any) => {
        if (weekDoc.exists) {
            const weekData = weekDoc.data();
            currentWeekData = weekData;

            // One-time migration for oversized documents
            if (allowMigration && weekData.playHistory && Array.isArray(weekData.playHistory) && weekData.playHistory.length > 0) {
                console.warn(`Migrating ${weekData.playHistory.length} plays for week ${weekId} to subcollection...`);
                const playsToMigrate = weekData.playHistory;
                const batch = db.batch();
                playsToMigrate.forEach((play: any) => {
                    // Ensure play is valid and has a timestamp to use as ID
                    if (play && play.timestamp) {
                        const playDocRef = weekDocRef.collection('plays').doc(play.timestamp.toString());
                        batch.set(playDocRef, play);
                    }
                });
                // After setting up all the play writes, update the main doc to remove the old array.
                batch.update(weekDocRef, { playHistory: firebase.firestore.FieldValue.delete() });
                batch.commit().then(() => {
                    console.log("Migration successful!");
                }).catch(err => {
                    console.error("Migration failed:", err);
                });
            }

            weekLoaded = true;
            maybeTriggerCallback('week');
        } else {
            // Document doesn't exist (e.g., new week)
            currentWeekData = null;
            weekLoaded = true;
            maybeTriggerCallback('week');
        }
    }, (weekError: any) => {
        if (weekError.code === 'not-found') {
            weekLoaded = true;
            callback({ data: null, error: weekError });
        } else {
            console.error("Error listening to game state:", weekError);
            weekLoaded = true;
            callback({ data: BLANK_WEEK_DATA, error: weekError });
        }
    });

    const unsubPlays = weekDocRef.collection('plays').orderBy('timestamp', 'asc').onSnapshot((playsSnapshot: any) => {
        currentPlaysData = playsSnapshot.docs.map((doc: any) => doc.data() as SerializablePlay);
        playsLoaded = true;
        maybeTriggerCallback('plays');
    }, (playsError: any) => {
        console.error("Error listening to plays subcollection:", playsError);
        playsLoaded = true;
        maybeTriggerCallback('plays');
    });

    // Return a function that unsubscribes from all active listeners
    return () => {
        unsubWeek();
        unsubPlays();
    };
};

// Save game state metadata (excluding plays)
export const saveGameStateToFirebase = (userId: string, weekId: string, gameState: any) => {
    // CRITICAL: Exclude playHistory from the object being saved.
    const { playHistory, ...metadata } = gameState;
    const cleanState = removeUndefinedValues(metadata);
    return weekCollection(userId).doc(weekId).set(cleanState, { merge: true });
};

// Functions to manage individual plays in the subcollection
export const savePlay = (userId: string, weekId: string, play: Play) => {
    const playDocId = play.timestamp.toString();
    // Convert Set to Array for Firestore
    const serializablePlay = {
        ...play,
        playerIds: Array.from(play.playerIds),
    };
    const cleanPlay = removeUndefinedValues(serializablePlay);
    return weekCollection(userId).doc(weekId).collection('plays').doc(playDocId).set(cleanPlay);
};

export const deletePlay = (userId: string, weekId: string, play: Play) => {
    const playDocId = play.timestamp.toString();
    return weekCollection(userId).doc(weekId).collection('plays').doc(playDocId).delete();
};

// Firestore batches hold at most 500 writes; stay well under it.
const DELETE_CHUNK = 400;

/** Delete every play in a week's `plays` subcollection, in chunks (no 500-write limit). */
export const deleteAllPlaysForWeek = async (userId: string, weekId: string) => {
    const playsRef = weekCollection(userId).doc(weekId).collection('plays');
    // eslint-disable-next-line no-constant-condition
    while (true) {
        const snapshot = await playsRef.limit(DELETE_CHUNK).get();
        if (snapshot.empty) return;
        const batch = db.batch();
        snapshot.docs.forEach((doc: any) => batch.delete(doc.ref));
        await batch.commit();
        if (snapshot.size < DELETE_CHUNK) return;
    }
};

export const resetPlaysForWeek = (userId: string, weekId: string) => deleteAllPlaysForWeek(userId, weekId);

/**
 * Delete a week completely: its plays subcollection first, then the week doc.
 * (Deleting only the doc leaves the plays behind, and they reappear if the id is reused. LOG-06)
 */
export const deleteWeekCompletely = async (userId: string, weekId: string) => {
    await deleteAllPlaysForWeek(userId, weekId);
    await weekCollection(userId).doc(weekId).delete();
};

/**
 * Remove one week from the schedule. Uses field deletes, because set(..., {merge: true})
 * keeps map keys that are missing from the payload (a deleted game's result kept
 * counting in the season record. LOG-06)
 */
export const removeWeekFromSchedule = (userId: string, weekId: string, remainingWeeks: string[]) => {
    const FieldPath = firebase.firestore.FieldPath;
    const del = firebase.firestore.FieldValue.delete();
    const args: any[] = [new FieldPath('schedule', 'weeks'), remainingWeeks];
    for (const key of ['opponents', 'cities', 'homeAway', 'dates', 'results']) {
        args.push(new FieldPath('schedule', key, weekId), del);
    }
    const [first, firstValue, ...rest] = args;
    return usersCollection().doc(userId).update(first, firstValue, ...rest);
};

/** Remove one game's saved result (Reset Week). */
export const clearWeekResult = (userId: string, weekId: string) => {
    const FieldPath = firebase.firestore.FieldPath;
    return usersCollection().doc(userId).update(new FieldPath('schedule', 'results', weekId), firebase.firestore.FieldValue.delete());
};

/** Update one game's saved result without touching the rest of the schedule. */
export const saveWeekResult = (userId: string, weekId: string, result: { ourScore: number; opponentScore: number }) => {
    const FieldPath = firebase.firestore.FieldPath;
    return usersCollection().doc(userId).update(new FieldPath('schedule', 'results', weekId), result);
};

/**
 * True when no week doc and no plays exist under this id. Checks the plays subcollection too,
 * because older doc-only deletes could leave plays behind without a parent doc. (LOG-03)
 */
export const isWeekIdUnused = async (userId: string, weekId: string): Promise<boolean> => {
    const weekRef = weekCollection(userId).doc(weekId);
    const [weekDoc, plays] = await Promise.all([
        weekRef.get({ source: 'server' }),
        weekRef.collection('plays').limit(1).get({ source: 'server' }),
    ]);
    return !weekDoc.exists && plays.empty;
};


// Real-time listener for user settings
export const listenToUserSettings = (userId: string, callback: (settings: any) => void) => {
    return usersCollection().doc(userId).onSnapshot((doc: any) => {
        if (doc.exists) {
            callback(doc.data() || {});
        } else {
            callback({}); // No settings found, return empty object
        }
    }, (error: any) => {
        console.error("Error listening to user settings:", error);
        callback({}); // On error, return empty object
    });
};

// Function to save user settings
export const saveUserSettingsToFirebase = (userId: string, settings: any) => {
    const cleanSettings = removeUndefinedValues(settings);
    return usersCollection().doc(userId).set(cleanSettings, { merge: true });
};


// Admin functions
// As cloud functions are not deployed, we use REST API for creating users securely.
// Updating passwords or completely deleting from Firebase Auth requires a secured backend.

/** Signed-in call to the server API. Errors carry the server's (safe) message. HLT-17 */
const apiFetch = async (path: string, init: { method: string; body?: unknown }) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error("Not logged in");
    const token = await currentUser.getIdToken();
    const response = await fetch(path, {
        method: init.method,
        headers: {
            ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            'Authorization': `Bearer ${token}`,
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || response.statusText);
    }
    return response.json();
};

export const createUser = async (email: string, password: string, role: string, teamName?: string) => {
    const data = await apiFetch('/api/admin/users', { method: 'POST', body: { email, password, role } });
    return { data: { uid: data.uid, email, role } };
};

export const deleteUser = (uid: string) =>
    apiFetch(`/api/admin/users/${encodeURIComponent(uid)}`, { method: 'DELETE' });

export const updateUser = (uid: string, updates: { email?: string; password?: string, role?: string }) =>
    apiFetch(`/api/admin/users/${encodeURIComponent(uid)}`, { method: 'PUT', body: updates });

export const getAllUsers = async (): Promise<any[]> => {
    const data = await apiFetch('/api/admin/users', { method: 'GET' });
    return (data.users || []).sort((a: any, b: any) => (a.email || '').localeCompare(b.email || ''));
};


export const getAllTeamPlaysForSeason = async (userId: string, seasonWeeks: string[]): Promise<Play[]> => {
    const allPlays: Play[] = [];
    const promises = seasonWeeks.map(async (weekId) => {
        try {
            const playsSnapshot = await usersCollection().doc(userId).collection('weeks').doc(weekId).collection('plays').get();
            playsSnapshot.forEach((playDoc: any) => {
                const data = playDoc.data() as Play;
                allPlays.push(data);
            });
        } catch (error) {
            console.error(`Error fetching plays for week ${weekId}:`, error);
        }
    });
    
    await Promise.all(promises);
    return allPlays.sort((a, b) => a.timestamp - b.timestamp);
};

/**
 * Fetches all data for all teams. This is a very expensive operation and should only be used in the admin panel.
 * It queries all users with the 'coach' role, then iterates through each of their 'weeks' subcollections.
 */
/** A team's weeks with their plays, fetched in parallel (was one week after another). HLT-07 */
const loadWeeksWithPlays = async (userDocRef: any): Promise<any[]> => {
    const weeksSnapshot = await userDocRef.collection('weeks').get();
    return Promise.all(weeksSnapshot.docs.map(async (weekDoc: any) => {
        const playsSnapshot = await weekDoc.ref.collection('plays').get();
        return { weekId: weekDoc.id, ...weekDoc.data(), playHistory: playsSnapshot.docs.map((playDoc: any) => playDoc.data()) };
    }));
};

export const getAllTeamData = async (): Promise<any[]> => {
    // Firestore security rules must allow this global read for it to work.
    const usersSnapshot = await db.collection('users').where('role', '==', 'coach').get();
    
    // Using Promise.all to fetch weeks data in parallel for all users.
    const promises = usersSnapshot.docs.map(async (userDoc: any) => {
        const userData = userDoc.data();
        // Ensure user has a team name before processing
        if (!userData.teamName) return null;

        const weeksData = await loadWeeksWithPlays(userDoc.ref);

        return {
            userId: userDoc.id,
            teamName: userData.teamName,
            teamCity: userData.teamCity,
            coachName: userData.coachName,
            ageGroup: userData.ageGroup,
            roster: userData.roster || [],
            weeks: weeksData
        };
    });

    const results = await Promise.all(promises);
    return results.filter((r): r is any => r !== null);
};

export const getSingleTeamData = async (userId: string): Promise<any[]> => {
    const userDocRef = db.collection('users').doc(userId);
    const userDoc = await userDocRef.get();
    if (!userDoc.exists) return [];
    
    const userData = userDoc.data();
    if (!userData || !userData.teamName) return [];

    const weeksData = await loadWeeksWithPlays(userDocRef);

    return [{
        userId: userDoc.id,
        teamName: userData.teamName,
        teamCity: userData.teamCity,
        coachName: userData.coachName,
        ageGroup: userData.ageGroup,
        roster: userData.roster || [],
        weeks: weeksData
    }];
};
export const callGeminiApi = (body: any) => apiFetch('/api/gemini/generate', { method: 'POST', body });
