import {CandlestickSeries, HistogramSeries, IChartApi, UTCTimestamp} from 'lightweight-charts';

// 캔들 · 거래량 색 (앱 공통 상승 · 하락 토큰과 같은 값)
const CANDLE_UP = "#2fcb8c";
const CANDLE_DN = "#f5506a";
const VOLUME_UP = "rgba(47, 203, 140, 0.4)";
const VOLUME_DN = "rgba(245, 80, 106, 0.4)";

export interface CandleData {
    time: UTCTimestamp;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

interface CandleStickRendererProps {
    chart: IChartApi | null;
    priceStep: number;
    pricePrecision: number;
}

// 데이터 처리 후 콜백을 위한 타입
export interface PositionSettings {
    fitContent?: boolean;
    setVisibleLogicalRange?: {
        from: number;
        to: number;
    };
}

// 같은 봉 객체들이 같은 순서로 들어 있으면 같은 데이터 (복사본 배열도 같다고 봄)
const sameBars = (a: CandleData[] | null, b: CandleData[]): boolean => {
    if (!a || a.length !== b.length) {
        return false;
    }

    for (let i = 0; i < b.length; i++) {
        if (a[i] !== b[i]) {
            return false;
        }
    }

    return true;
};

class CandleStickRenderer {
    private readonly chart: IChartApi | null;
    private mainSeries: ReturnType<IChartApi['addSeries']> | null = null;
    private volumeSeries: ReturnType<IChartApi['addSeries']> | null = null;
    private readonly priceStep: number;
    private readonly pricePrecision: number;

    // 시리즈마다 마지막으로 넣은 봉 배열: 같은 데이터를 다시 넣지 않음
    //   (setData는 모든 시리즈의 시간축을 다시 합쳐 6만 봉에 수백 ms → 첫 화면 · 심볼 전환이 그만큼 늦어짐)
    private volumeBars: CandleData[] | null = null;
    private mainBars: CandleData[] | null = null;

    constructor({chart, priceStep, pricePrecision}: CandleStickRendererProps) {
        this.chart = chart;
        this.priceStep = priceStep;
        this.pricePrecision = pricePrecision;
    }

    public initVolumeSeries() {
        if (!this.chart) {
            return;
        }

        // 이미 초기화되어 있으면 무시
        if (this.volumeSeries) {
            return;
        }

        try {
            // 볼륨 시리즈 생성 (Pane 0 확보용)
            this.volumeSeries = this.chart.addSeries(HistogramSeries, {
                priceScaleId: "volume",
                priceFormat: {
                    type: "volume",
                    minMove: this.priceStep,
                    precision: this.pricePrecision
                },
                lastValueVisible: false,
                priceLineVisible: false
            }, 0);

            this.volumeSeries.priceScale().applyOptions({
                scaleMargins: {
                    top: 0.75,
                    bottom: 0.0
                }
            });
        } catch (error) {
            console.error("[CandleStickRenderer] 볼륨 시리즈 초기화 중 오류 발생:", error);
            this.volumeSeries = null;
        }
    }

    public initMainSeries() {
        if (!this.chart) {
            return;
        }

        // 이미 초기화되어 있으면 무시
        if (this.mainSeries) {
            return;
        }

        try {
            // 메인 캔들스틱 시리즈 생성 (마지막에 생성하여 Z-index 최상위 확보)
            this.mainSeries = this.chart.addSeries(CandlestickSeries, {
                upColor: CANDLE_UP,
                downColor: CANDLE_DN,
                borderUpColor: CANDLE_UP,
                borderDownColor: CANDLE_DN,
                wickUpColor: CANDLE_UP,
                wickDownColor: CANDLE_DN,
                priceFormat: {
                    type: 'price',
                    minMove: this.priceStep,
                    precision: this.pricePrecision
                },
                lastValueVisible: false,
                priceLineVisible: false
            }, 0);

            window.mainSeries = this.mainSeries;

            // 차트 DOM 요소 스타일 설정
            const chartContainer = document.getElementById('chart-main-container');
            if (chartContainer) {
                const chartElement = chartContainer.querySelector('.tv-lightweight-charts');
                if (chartElement) {
                    (chartElement as HTMLElement).style.zIndex = '20';
                    (chartElement as HTMLElement).style.position = 'relative';
                    (chartElement as HTMLElement).style.display = 'block';
                    (chartElement as HTMLElement).style.visibility = 'visible';
                }
            }

            // 강제 리플로우
            if (chartContainer) {
                void chartContainer.offsetHeight;
            }
        } catch (error) {
            console.error("[CandleStickRenderer] 메인 시리즈 초기화 중 오류 발생:", error);
            this.mainSeries = null;
        }
    }

    public initSeries() {
        this.initVolumeSeries();
        this.initMainSeries();
    }

    public removeSeries() {
        if (!this.chart) return;

        if (this.mainSeries) {
            this.chart.removeSeries(this.mainSeries);
            this.mainSeries = null;
        }

        if (this.volumeSeries) {
            this.chart.removeSeries(this.volumeSeries);
            this.volumeSeries = null;
        }

        this.mainBars = null;
        this.volumeBars = null;
    }

    // 거래량 시리즈만 반영 (구간 이어 붙이기를 프레임마다 나눠 반영할 때 씀)
    public updateVolume(data: CandleData[]) {
        if (!this.volumeSeries || sameBars(this.volumeBars, data)) {
            return;
        }

        this.volumeBars = data.slice();
        this.volumeSeries.setData(data.map((bar, index) => {
            if (bar.close === null || bar.open === null) {
                return {
                    time: bar.time,
                    value: bar.volume === null ? NaN : bar.volume,
                    color: VOLUME_UP
                };
            }

            let color: string;

            // 시가 == 종가인 경우 (도지 캔들)
            if (bar.open === bar.close) {
                // 첫 번째 캔들이거나 이전 종가가 없으면 기본 캔들 색상 로직 사용
                if (index === 0 || data[index - 1].close === null) {
                    color = bar.close >= bar.open ? VOLUME_UP : VOLUME_DN;
                } else {
                    // 이전 종가와 비교
                    const previousClose = data[index - 1].close;
                    color = bar.close >= previousClose ? VOLUME_UP : VOLUME_DN;
                }
            } else {
                // 기존 방식: 시가 vs 종가
                color = bar.close >= bar.open ? VOLUME_UP : VOLUME_DN;
            }

            return {
                time: bar.time,
                value: bar.volume === null ? NaN : bar.volume,
                color: color
            };
        }));
    }

    // 캔들스틱 시리즈만 반영
    public updateMain(data: CandleData[]) {
        if (!this.mainSeries || sameBars(this.mainBars, data)) {
            return;
        }

        this.mainBars = data.slice();
        this.mainSeries.setData(data.map(bar => ({
            time: bar.time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close
        })));
    }

    public updateData(data: CandleData[], positionSettings?: PositionSettings) {
        if (!this.chart) {
            return;
        }

        try {
            this.updateVolume(data);
            this.updateMain(data);

            // 위치 설정이 있다면 적용
            if (positionSettings) {
                if (positionSettings.fitContent) {
                    this.chart.timeScale().fitContent();
                }

                if (positionSettings.setVisibleLogicalRange) {
                    this.chart.timeScale().setVisibleLogicalRange(positionSettings.setVisibleLogicalRange);
                }
            }

            // 차트 업데이트 후 z-index 확인 및 재조정
            const chartContainer = document.getElementById('chart-main-container');
            if (chartContainer) {
                const chartElement = chartContainer.querySelector('.tv-lightweight-charts');
                if (chartElement) {
                    (chartElement as HTMLElement).style.zIndex = '20';
                    (chartElement as HTMLElement).style.position = 'relative';
                    (chartElement as HTMLElement).style.display = 'block';
                    (chartElement as HTMLElement).style.visibility = 'visible';
                }

                // 강제 리플로우
                void chartContainer.offsetHeight;
            }
        } catch (error) {
            console.error("[CandleStickRenderer] 데이터 업데이트 중 오류 발생:", error);
        }
    }

    public dispose() {
        this.removeSeries();
    }
}

export default CandleStickRenderer;
