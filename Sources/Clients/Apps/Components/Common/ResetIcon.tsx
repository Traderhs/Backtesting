import './ResetIcon.css';

/**
 * 초기화 아이콘 (반시계 방향 원 화살표): 초기화 버튼은 모두 이것을 씀
 * - VS Code 의 refresh 모양(시계 방향)을 좌우로 뒤집은 것
 * - 누를 때 한 바퀴 도는 효과는 useResetSpin
 */
export default function ResetIcon({size}: { size: number }) {
    return (
        <svg className="bb-reset-ic" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" strokeWidth={0.25}
             aria-hidden="true">
            <path transform="matrix(0 1 1 0 0 0)" fillRule="evenodd" clipRule="evenodd"
                  d="M4.681 3H2V2h3.5l.5.5V6H5V4a5 5 0 1 0 4.53-.761l.302-.954A6 6 0 1 1 4.681 3z"/>
        </svg>
    );
}
