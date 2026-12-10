import React, { useState } from 'react';
import LeaderboardView from './LeaderboardView';
import AdminUserManagement from './AdminUserManagement';
import { LogoutIcon, SpinnerIcon } from './icons';
import { signOut } from '../firebase';

const AdminIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048" className={className} fill="none" stroke="currentColor">
        <g strokeWidth="76" strokeLinecap="round" strokeLinejoin="round">
            <path d="M 102,522 V 1888 H 1300 V 1729" />
            <path d="M 276,344 V 1710 H 1476 V 138 H 560 Z M 560,138 V 344 H 276 m 1200,112 h 99 L 1685.5946,311.22155 M 1476,674 h 136 l 68,-94 h 108 m -312,340 h 168 m -168,248 h 136 l 68,92 h 108 m -312,124 h 98 l 116.0153,150.9597" />
            <path d="m 592,466 h 51.99998 M 834,466 h 94 m 192,0 h 52 M 456,618 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52 M 456,770 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52 M 456,924 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52 m -852,152 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52 m -852,152 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52 m -852,152 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52 m -852,154 h 52 m 186,0 h 94 m 188,0 h 94 m 186,0 h 52" />
            <circle cx="1740" cy="240" r="80" />
            <circle cx="1868" cy="580" r="80" />
            <circle cx="1724" cy="920" r="80" />
            <circle cx="1868" cy="1260" r="80" />
            <circle cx="1740" cy="1600" r="80" />
        </g>
    </svg>
);

const AdminContainer: React.FC<{ user: any }> = ({ user }) => {
    const [activeTab, setActiveTab] = useState<'users' | 'teams' | 'players' | 'awards'>('users');
    const [isSigningOut, setIsSigningOut] = useState(false);

    const handleSignOut = async () => {
        setIsSigningOut(true);
        try {
            await signOut();
            window.location.reload();
        } catch (error) {
            console.error("Sign out error:", error);
            setIsSigningOut(false);
        }
    };

    const viewTabButtonStyle = "py-3 px-4 font-bold border-b-2 transition-colors duration-200 text-base whitespace-nowrap";
    const activeViewTabStyle = "border-[var(--accent-primary)] text-[var(--accent-primary)]";
    const inactiveViewTabStyle = "border-transparent text-[var(--text-secondary)] hover:text-white";

    return (
        <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col overflow-hidden">
            <header className="flex justify-between items-center px-4 py-3 border-b border-[var(--border-primary)] glass-effect sticky top-0 z-30 shrink-0">
                 <div className="flex items-center gap-3">
                     <AdminIcon className="w-8 h-8 text-[var(--accent-primary)]" />
                     <h1 className="text-xl font-bold truncate">Admin Portal</h1>
                 </div>
                 <div className="flex items-center gap-4 shrink-0">
                     <span className="text-xs text-[var(--text-secondary)] hidden sm:inline">Logged in as {user.email}</span>
                     <button
                        onClick={handleSignOut}
                        disabled={isSigningOut}
                        className="flex items-center gap-2 px-3 py-1.5 text-sm font-semibold bg-transparent text-[var(--text-secondary)] rounded-md hover:bg-[var(--bg-tertiary)] hover:text-white transition-colors disabled:opacity-50"
                    >
                        {isSigningOut ? <SpinnerIcon className="w-5 h-5" /> : <LogoutIcon className="w-5 h-5" />}
                        <span className="hidden sm:inline">Sign Out</span>
                    </button>
                 </div>
            </header>

            <div className="px-4 border-b border-[var(--border-primary)] overflow-x-auto no-scrollbar shrink-0">
                <nav className="flex -mb-px">
                    <button onClick={() => setActiveTab('users')} className={`${viewTabButtonStyle} ${activeTab === 'users' ? activeViewTabStyle : inactiveViewTabStyle}`}>Users</button>
                    <button onClick={() => setActiveTab('teams')} className={`${viewTabButtonStyle} ${activeTab === 'teams' ? activeViewTabStyle : inactiveViewTabStyle}`}>Team Stats</button>
                    <button onClick={() => setActiveTab('players')} className={`${viewTabButtonStyle} ${activeTab === 'players' ? activeViewTabStyle : inactiveViewTabStyle}`}>Players Stats</button>
                    <button onClick={() => setActiveTab('awards')} className={`${viewTabButtonStyle} ${activeTab === 'awards' ? activeViewTabStyle : inactiveViewTabStyle}`}>Awards</button>
                </nav>
            </div>

            <main className="flex-grow p-4 sm:p-6 overflow-y-auto no-scrollbar">
                {activeTab === 'users' && <AdminUserManagement />}
                {activeTab === 'teams' && <LeaderboardView isAdmin={true} activeViewOverride="teams" hideTabs={true} />}
                {activeTab === 'players' && <LeaderboardView isAdmin={true} activeViewOverride="players" hideTabs={true} />}
                {activeTab === 'awards' && <LeaderboardView isAdmin={true} activeViewOverride="awards" hideTabs={true} />}
            </main>
        </div>
    );
};

export default AdminContainer;