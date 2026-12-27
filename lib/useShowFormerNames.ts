'use client';

import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'ui_show_former_names';
const SAME_TAB_EVENT = 'uiShowFormerNamesChanged';

function readStoredPreference(): boolean {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === null) return true;
        return stored !== 'false';
    } catch {
        return true;
    }
}

export function useShowFormerNames(): [boolean, (value: boolean) => void] {
    // Default false on SSR / initial render to avoid hydration mismatches, then sync from localStorage (defaulting to true when unset).
    const [showFormerNames, setShowFormerNamesState] = useState(false);

    useEffect(() => {
        const handleStorage = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) {
                setShowFormerNamesState(e.newValue === null ? true : e.newValue !== 'false');
            }
        };

        const handleSameTab = (e: Event) => {
            const detail = (e as CustomEvent<boolean>).detail;
            setShowFormerNamesState(Boolean(detail));
        };

        window.addEventListener('storage', handleStorage);
        window.addEventListener(SAME_TAB_EVENT, handleSameTab);

        const timer = window.setTimeout(() => {
            setShowFormerNamesState(readStoredPreference());
        }, 0);

        return () => {
            window.clearTimeout(timer);
            window.removeEventListener('storage', handleStorage);
            window.removeEventListener(SAME_TAB_EVENT, handleSameTab);
        };
    }, []);

    const setShowFormerNames = useCallback((value: boolean) => {
        try {
            localStorage.setItem(STORAGE_KEY, value ? 'true' : 'false');
        } catch {
            // Ignore storage errors
        }
        setShowFormerNamesState(value);
        window.dispatchEvent(new CustomEvent(SAME_TAB_EVENT, { detail: value }));
    }, []);

    return [showFormerNames, setShowFormerNames];
}
