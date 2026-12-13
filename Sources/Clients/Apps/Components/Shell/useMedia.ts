import {useSyncExternalStore} from 'react';

// 창 폭 기준 (theme.css 의 '좁은 창' 규칙과 같은 값)
export const RAIL = '(max-width: 900px)';      // 사이드바를 아이콘만
export const NARROW = '(max-width: 600px)';    // 상단바 글자 줄임

// 미디어 조건이 맞는지 (창 크기가 바뀌면 다시 그림)
export const useMedia = (query: string) => useSyncExternalStore(
    cb => {
        const m = window.matchMedia(query);
        m.addEventListener('change', cb);
        return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
);
