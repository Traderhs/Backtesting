import {Component} from 'react';
import {fadeOut} from './fadeOut';

interface Props {
    value: number | string | undefined;             // 바뀌면 전환 (undefined = 아직 내용 없음: 첫 내용은 효과 없이 바로)
    box: () => HTMLElement | null | undefined;      // 내용이 든 스크롤 상자 (부모가 위치 기준이어야 함)
    head?: string;                                  // 상자 안에 그대로 둘 머리(탭 줄) 선택자. 있으면 그 아래만 바뀜
    cover?: string;                                 // 상자 뒤 바탕 (기본: 본문 바탕)
}

/**
 * 화면 안쪽 내용 바꾸기(안쪽 탭 · 파일 · 로그 조건): 메인 화면 전환과 같은 효과
 * - 새 내용은 바로 제자리에 있고, 앞 내용의 사본이 그 위에서 옅어짐 (움직임 없음)
 * - 앞 내용은 바뀌기 직전에만 뜰 수 있어 클래스 컴포넌트로 둠 (같은 일을 하는 훅이 없음)
 * - 사본은 바탕까지 칠한 불투명 상자이고 스크롤 상자가 아니라서 옅어지는 동안에도 글자 굵기가 그대로
 */
export default class SwapFade extends Component<Props> {
    private stop?: () => void;

    getSnapshotBeforeUpdate(prev: Props) {
        const {value, box: find, head, cover = 'var(--bb-stage)'} = this.props;
        const box = prev.value === value || prev.value === undefined ? null : find();
        const parent = box?.parentElement;
        if (!box || !parent || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return null;
        }

        const r = box.getBoundingClientRect();
        const p = parent.getBoundingClientRect();
        const bar = head ? box.querySelector(head)?.getBoundingClientRect().bottom ?? r.top : r.top;
        const top = Math.max(0, bar - r.top);           // 머리 아래부터

        const old = document.createElement('div');
        old.className = 'bb-swap-old';
        old.inert = true;
        old.style.left = `${r.left - p.left - parent.clientLeft}px`;
        old.style.top = `${r.top - p.top - parent.clientTop + top}px`;

        const copy = box.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.bb-swap-old').forEach(el => el.remove());
        copy.style.inset = `${-top}px auto auto 0`;
        copy.style.width = `${box.clientWidth}px`;
        copy.style.height = `${box.clientHeight}px`;
        copy.style.background = cover;
        copy.style.overflow = 'hidden';
        copy.style.scrollbarGutter = 'auto';
        old.append(copy);

        // 사본은 스크롤이 맨 위에서 시작하므로 원래 자리를 적어 둠
        const from = [box, ...box.querySelectorAll('*')];
        const to = [copy, ...copy.querySelectorAll('*')];
        const scrolled = from.length === to.length
            ? from.flatMap((el, i) => el.scrollTop || el.scrollLeft ? [{el: to[i], left: el.scrollLeft, top: el.scrollTop}] : [])
            : [];

        return {parent, old, scrolled, top, width: box.clientWidth, height: box.clientHeight};
    }

    componentDidUpdate(_prev: Props, _state: unknown, shot: ReturnType<SwapFade['getSnapshotBeforeUpdate']>) {
        if (!shot) {
            return;
        }

        this.stop?.();
        const {parent, old, scrolled, top, width, height} = shot;

        // 앞뒤 내용 어느 쪽의 스크롤바도 덮지 않음 (덮으면 옅어지는 동안 스크롤바가 깜빡임)
        const box = this.props.box();
        old.style.width = `${Math.min(width, box?.clientWidth ?? width)}px`;
        old.style.height = `${Math.min(height, box?.clientHeight ?? height) - top}px`;
        parent.append(old);
        scrolled.forEach(({el, left, top}) => el.scrollTo({left, top, behavior: 'instant'}));

        const fade = fadeOut(old);
        this.stop = () => old.remove();
        fade.onfinish = this.stop;
    }

    componentWillUnmount() {
        this.stop?.();
    }

    render() {
        return null;
    }
}
