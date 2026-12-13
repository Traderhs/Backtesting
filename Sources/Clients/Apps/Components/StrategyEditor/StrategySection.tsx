import React, {useRef} from 'react';
import {useStrategy} from './StrategyContext';
import {FolderOpen, Plus, X} from 'lucide-react';
import {EditorGroup, PathText} from './EditorUI';
import './StrategyEditor.css';

// 공통 파일 다이얼로그 유틸
// 선택된 디렉토리 경로를 POSIX 스타일로 반환, 실패 시 null
async function selectDirectory(): Promise<string | null> {
    try {
        if (!window.electronAPI) {
            console.error('Electron API가 사용 불가능합니다.');
            return null;
        }

        const result = await window.electronAPI.selectPath('directory');
        if (result && !result.canceled && result.filePaths && result.filePaths.length > 0) {
            return (result.filePaths[0] || '').replace(/\\/g, '/');
        }
    } catch (err) {
        console.error('폴더 선택 오류:', err);
    }

    return null;
}

const toPosix = (p: string) => (p || '').replace(/\\/g, '/');

const joinPosix = (basePath: string, childPath: string) => {
    const base = toPosix(basePath).replace(/\/+$/, '');
    const child = toPosix(childPath).replace(/^\/+/, '');

    if (!base) {
        return child;
    }

    return `${base}/${child}`;
};

const isDefaultDir = (path: string, defaultPath: string) => {
    if (!path) {
        return false;
    }

    return toPosix(path) === toPosix(defaultPath);
};

/**
 * 전략 설정 섹션
 * 전략 · 지표 폴더 관리 (전략 선택은 페이지 제목의 StrategyPicker)
 */
export default function StrategySection() {
    const {engineConfig, strategyConfig, setStrategyConfig} = useStrategy();

    // 스크롤 컨테이너 ref
    const strategyHeaderScrollRef = useRef<HTMLDivElement>(null);
    const strategySourceScrollRef = useRef<HTMLDivElement>(null);
    const indicatorHeaderScrollRef = useRef<HTMLDivElement>(null);
    const indicatorSourceScrollRef = useRef<HTMLDivElement>(null);

    // 스크롤 헬퍼: 레이아웃 업데이트가 끝난 다음 프레임에 끝까지 스크롤
    const scrollToBottom = (ref: React.RefObject<HTMLDivElement | null>) => {
        const el = ref.current;
        if (!el) return;

        // 두 프레임 보장: 렌더/레이아웃이 완료되도록 함
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                el.scrollTop = el.scrollHeight;
            });
        });

        // 추가 안전망: 한 번 더 작은 지연으로 보정
        setTimeout(() => {
            if (el.scrollTop + el.clientHeight < el.scrollHeight) {
                el.scrollTop = el.scrollHeight;
            }
        }, 50);
    };

    // 경로 정규화
    const normalizePath = (p: string) => (p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '');

    // 특정 경로가 있는 항목으로 스크롤
    const scrollToPath = (ref: React.RefObject<HTMLDivElement | null>, path: string) => {
        const el = ref.current;
        if (!el) {
            return;
        }

        const candidates = Array.from(el.querySelectorAll<HTMLElement>('[data-path]'));
        const normalized = normalizePath(path);
        const target = candidates.find(c => normalizePath(c.getAttribute('data-path') || '') === normalized) as HTMLElement | undefined;

        if (!target) {
            // 폴백
            scrollToBottom(ref);
            return;
        }

        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                el.scrollTop = target.offsetTop;
            });
        });

        setTimeout(() => {
            if (el.scrollTop + el.clientHeight < target.offsetTop + target.clientHeight) {
                el.scrollTop = target.offsetTop;
            }
        }, 50);
    };

    const project_dir = toPosix(engineConfig?.projectDirectory || '').replace(/\/+$/, '');
    const default_strategy_header_dir = joinPosix(project_dir, 'Includes/Strategies');
    const default_strategy_source_dir = joinPosix(project_dir, 'Sources/Cores/Strategies');
    const default_indicator_header_dir = joinPosix(project_dir, 'Includes/Indicators');
    const default_indicator_source_dir = joinPosix(project_dir, 'Sources/Cores/Indicators');


    // 전략 헤더 폴더 추가
    const handleAddHeaderFolder = async () => {
        const selected = await selectDirectory();
        if (!selected) {
            return;
        }

        const normalized = normalizePath(selected);
        const current = strategyConfig || {name: '', strategyHeaderDirs: [], strategySourceDirs: []};
        const existsIndex = (current.strategyHeaderDirs || []).findIndex(d => normalizePath(d) === normalized);
        if (existsIndex !== -1) {
            // 중복은 추가하지 않고 해당 항목으로 스크롤
            scrollToPath(strategyHeaderScrollRef, normalized);
            return;
        }

        const newFolders = [...(current.strategyHeaderDirs || []), selected];
        setStrategyConfig(prev => ({...(prev || current), strategyHeaderDirs: newFolders}));

        // 스크롤을 하단으로 이동
        scrollToBottom(strategyHeaderScrollRef);
    };

    // 전략 헤더 폴더 제거
    const handleRemoveHeaderFolder = (index: number) => {
        const current = strategyConfig || {name: '', strategyHeaderDirs: [], strategySourceDirs: []};
        const newFolders = (current.strategyHeaderDirs || []).filter((_, i) => i !== index);
        setStrategyConfig(prev => ({...(prev || current), strategyHeaderDirs: newFolders}));
    };

    // 전략 소스 폴더 추가
    const handleAddSourceFolder = async () => {
        const selected = await selectDirectory();
        if (!selected) {
            return;
        }

        const normalized = normalizePath(selected);
        const current = strategyConfig || {name: '', strategyHeaderDirs: [], strategySourceDirs: []};
        const existsIndex = (current.strategySourceDirs || []).findIndex(d => normalizePath(d) === normalized);
        if (existsIndex !== -1) {
            // 중복은 추가하지 않고 해당 항목으로 스크롤
            scrollToPath(strategySourceScrollRef, normalized);
            return;
        }

        const newFolders = [...(current.strategySourceDirs || []), selected];
        setStrategyConfig(prev => ({...(prev || current), strategySourceDirs: newFolders}));

        // 스크롤을 하단으로 이동
        scrollToBottom(strategySourceScrollRef);
    };

    // 전략 소스 폴더 제거
    const handleRemoveSourceFolder = (index: number) => {
        const current = strategyConfig || {name: '', strategyHeaderDirs: [], strategySourceDirs: []};
        const newFolders = (current.strategySourceDirs || []).filter((_, i) => i !== index);
        setStrategyConfig(prev => ({...(prev || current), strategySourceDirs: newFolders}));
    };

    // 지표 헤더 폴더 추가
    const handleAddIndicatorHeaderFolder = async () => {
        const selected = await selectDirectory();
        if (!selected) {
            return;
        }

        const normalized = normalizePath(selected);
        const current = strategyConfig || {
            name: '',
            strategyHeaderDirs: [],
            strategySourceDirs: [],
            indicatorHeaderDirs: [],
            indicatorSourceDirs: []
        };
        const existsIndex = (current.indicatorHeaderDirs || []).findIndex(d => normalizePath(d) === normalized);
        if (existsIndex !== -1) {
            // 중복은 추가하지 않고 해당 항목으로 스크롤
            scrollToPath(indicatorHeaderScrollRef, normalized);
            return;
        }

        const newFolders = [...(current.indicatorHeaderDirs || []), selected];
        setStrategyConfig(prev => ({...(prev || current), indicatorHeaderDirs: newFolders}));

        // 스크롤을 하단으로 이동
        scrollToBottom(indicatorHeaderScrollRef);
    };

    // 지표 헤더 폴더 제거
    const handleRemoveIndicatorHeaderFolder = (index: number) => {
        const current = strategyConfig || {
            name: '',
            strategyHeaderDirs: [],
            strategySourceDirs: [],
            indicatorHeaderDirs: [],
            indicatorSourceDirs: []
        };
        const newFolders = (current.indicatorHeaderDirs || []).filter((_, i) => i !== index);
        setStrategyConfig(prev => ({...(prev || current), indicatorHeaderDirs: newFolders}));
    };

    // 지표 소스 폴더 추가
    const handleAddIndicatorSourceFolder = async () => {
        const selected = await selectDirectory();
        if (!selected) {
            return;
        }

        const normalized = normalizePath(selected);
        const current = strategyConfig || {
            name: '',
            strategyHeaderDirs: [],
            strategySourceDirs: [],
            indicatorHeaderDirs: [],
            indicatorSourceDirs: []
        };
        const existsIndex = (current.indicatorSourceDirs || []).findIndex(d => normalizePath(d) === normalized);
        if (existsIndex !== -1) {
            // 중복은 추가하지 않고 해당 항목으로 스크롤
            scrollToPath(indicatorSourceScrollRef, normalized);
            return;
        }

        const newFolders = [...(current.indicatorSourceDirs || []), selected];
        setStrategyConfig(prev => ({...(prev || current), indicatorSourceDirs: newFolders}));

        // 스크롤을 하단으로 이동
        scrollToBottom(indicatorSourceScrollRef);
    };

    // 지표 소스 폴더 제거
    const handleRemoveIndicatorSourceFolder = (index: number) => {
        const current = strategyConfig || {
            name: '',
            strategyHeaderDirs: [],
            strategySourceDirs: [],
            indicatorHeaderDirs: [],
            indicatorSourceDirs: []
        };
        const newFolders = (current.indicatorSourceDirs || []).filter((_, i) => i !== index);
        setStrategyConfig(prev => ({...(prev || current), indicatorSourceDirs: newFolders}));
    };

    // 폴더 목록 묶음 (전략/지표 × 헤더/소스)
    const renderFolderGroup = (
        title: string,
        dirs: string[],
        defaultDir: string,
        scrollRef: React.RefObject<HTMLDivElement | null>,
        onAdd: () => void,
        onRemove: (index: number) => void,
        emptyText: string
    ) => (
        <EditorGroup
            title={title}
            count={`${dirs.length}개`}
            actions={(
                <button type="button" onClick={onAdd} className="se-btn ghost sm">
                    <Plus size={15} strokeWidth={1.75}/><span>폴더 추가</span>
                </button>
            )}
        >
            <div className="se-flist" ref={scrollRef}>
                {dirs.length === 0 && <p className="se-flist-empty">{emptyText}</p>}

                {dirs.map((folder, index) => (
                    <div key={index} data-path={normalizePath(folder)} className="se-fi">
                        <FolderOpen size={15} strokeWidth={1.75} className="se-path-icon" aria-hidden="true"/>
                        <PathText value={folder} placeholder="폴더 경로"/>

                        {isDefaultDir(folder, defaultDir) ? (
                            <span className="se-tag">기본</span>
                        ) : (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onRemove(index);
                                }}
                                onPointerDown={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                                className="se-ib danger"
                                data-tip="폴더 제거"
                                aria-label={`${folder} 폴더 제거`}
                            >
                                <X size={14} strokeWidth={1.75}/>
                            </button>
                        )}
                    </div>
                ))}
            </div>
        </EditorGroup>
    );

    return (
        <>
            <div className="se-cols">
                {renderFolderGroup('전략 헤더 폴더', strategyConfig?.strategyHeaderDirs || [], default_strategy_header_dir,
                    strategyHeaderScrollRef, handleAddHeaderFolder, handleRemoveHeaderFolder,
                    '추가된 전략 헤더 폴더가 없습니다.')}
                {renderFolderGroup('전략 소스 폴더', strategyConfig?.strategySourceDirs || [], default_strategy_source_dir,
                    strategySourceScrollRef, handleAddSourceFolder, handleRemoveSourceFolder,
                    '추가된 전략 소스 폴더가 없습니다.')}
            </div>

            <div className="se-cols">
                {renderFolderGroup('지표 헤더 폴더', strategyConfig?.indicatorHeaderDirs || [], default_indicator_header_dir,
                    indicatorHeaderScrollRef, handleAddIndicatorHeaderFolder, handleRemoveIndicatorHeaderFolder,
                    '추가된 지표 헤더 폴더가 없습니다.')}
                {renderFolderGroup('지표 소스 폴더', strategyConfig?.indicatorSourceDirs || [], default_indicator_source_dir,
                    indicatorSourceScrollRef, handleAddIndicatorSourceFolder, handleRemoveIndicatorSourceFolder,
                    '추가된 지표 소스 폴더가 없습니다.')}
            </div>
        </>
    );
}
