import {useStrategy} from './StrategyContext';
import {EditorGroup, EditorRow, PathField} from './EditorUI';
import './StrategyEditor.css';

// 기본 경로 상수
const DEFAULT_EXCHANGE_INFO_PATH = 'Data/exchange_info.json';
const DEFAULT_LEVERAGE_BRACKET_PATH = 'Data/leverage_bracket.json';

export default function ExchangeSection() {
    const {exchangeConfig, setExchangeConfig, lastDataUpdates, engineConfig} = useStrategy();

    const updateConfig = (key: keyof typeof exchangeConfig, value: string) => {
        setExchangeConfig(prev => ({...prev, [key]: value}));
    };

    const toPosix = (p: string) => (p || '').replace(/\\/g, '/');

    const joinPosix = (basePath: string, childPath: string) => {
        const base = toPosix(basePath).replace(/\/+$/, '');
        const child = toPosix(childPath).replace(/^\/+/, '');

        if (!base) {
            return child;
        }

        return `${base}/${child}`;
    };

    const inferProjectDirFromPath = (p: string): string => {
        const normalized = toPosix(p);
        const m = normalized.match(/^(.*)\/Data\/(exchange_info\.json|leverage_bracket\.json)$/);
        return m ? m[1] : '';
    };

    const handleSelectExchangeInfoPath = async () => {
        try {
            if (!window.electronAPI) {
                console.error('Electron API가 사용 불가능합니다.');
                return;
            }

            const result = await window.electronAPI.selectPath('file');

            if (result && !result.canceled && result.filePaths.length > 0) {
                updateConfig('exchangeInfoPath', toPosix(result.filePaths[0]));
            }
        } catch (error) {
            console.error('파일 선택 오류:', error);
        }
    };

    const handleSelectLeverageBracketPath = async () => {
        try {
            if (!window.electronAPI) {
                console.error('Electron API가 사용 불가능합니다.');
                return;
            }

            const result = await window.electronAPI.selectPath('file');

            if (result && !result.canceled && result.filePaths.length > 0) {
                updateConfig('leverageBracketPath', toPosix(result.filePaths[0]));
            }
        } catch (error) {
            console.error('파일 선택 오류:', error);
        }
    };

    const handleResetExchangeInfoPath = () => {
        const base_dir = toPosix(engineConfig?.projectDirectory || '').replace(/\/+$/, '') || inferProjectDirFromPath(exchangeConfig.exchangeInfoPath);
        if (!base_dir) {
            return;
        }

        updateConfig('exchangeInfoPath', joinPosix(base_dir, DEFAULT_EXCHANGE_INFO_PATH));
    };

    const handleResetLeverageBracketPath = () => {
        const base_dir = toPosix(engineConfig?.projectDirectory || '').replace(/\/+$/, '') || inferProjectDirFromPath(exchangeConfig.leverageBracketPath);
        if (!base_dir) {
            return;
        }

        updateConfig('leverageBracketPath', joinPosix(base_dir, DEFAULT_LEVERAGE_BRACKET_PATH));
    };

    return (
        <div className="se-cols">
            <EditorGroup title="API 환경 변수">
                <EditorRow label="API 키" hint="API 키를 담은 환경 변수 이름">
                    <input type="text" value={exchangeConfig.apiKeyEnvVar}
                           onChange={(e) => updateConfig('apiKeyEnvVar', e.currentTarget.value)}
                           placeholder="환경 변수 이름"
                           className="se-input mono w-env"
                           spellCheck={false}
                    />
                </EditorRow>

                <EditorRow label="API 시크릿" hint="API 시크릿을 담은 환경 변수 이름">
                    <input type="text" value={exchangeConfig.apiSecretEnvVar}
                           onChange={(e) => updateConfig('apiSecretEnvVar', e.currentTarget.value)}
                           placeholder="환경 변수 이름"
                           className="se-input mono w-env"
                           spellCheck={false}
                    />
                </EditorRow>
            </EditorGroup>

            <EditorGroup title="거래소 메타데이터">
                <EditorRow label="거래소 정보" hint="거래소 정보 파일 경로">
                    <PathField
                        kind="file"
                        value={exchangeConfig.exchangeInfoPath}
                        placeholder="거래소 정보 파일 경로"
                        onReset={handleResetExchangeInfoPath}
                        onBrowse={handleSelectExchangeInfoPath}
                        browseTitle="거래소 정보 파일 선택"
                    />
                </EditorRow>

                <EditorRow label="레버리지 구간" hint="레버리지 구간 파일 경로">
                    <PathField
                        kind="file"
                        value={exchangeConfig.leverageBracketPath}
                        placeholder="레버리지 구간 파일 경로"
                        onReset={handleResetLeverageBracketPath}
                        onBrowse={handleSelectLeverageBracketPath}
                        browseTitle="레버리지 구간 파일 선택"
                    />
                </EditorRow>

                <EditorRow label="마지막 업데이트" hint="바 데이터 업데이트 때 함께 갱신">
                    <span className={`se-value-text num${lastDataUpdates ? '' : ' muted'}`}>
                        {lastDataUpdates || '업데이트 기록 없음'}
                    </span>
                </EditorRow>
            </EditorGroup>
        </div>
    );
}
