<p align="center">
  <img src="Docs/Images/backboard.ico" alt="BackBoard" width="84" />
</p>

<h1 align="center">Backtesting · BackBoard</h1>

<p align="center">
  <b>A multi-symbol backtesting engine built to behave like Binance USDⓈ-M Futures,<br/>
  and a desktop workbench to write, run and dissect every trade.</b>
</p>

<p align="center">
  <a href="https://github.com/Traderhs/Backtesting/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Traderhs/Backtesting?color=e9b84e&label=release&style=flat-square" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20x64-2f81f7?style=flat-square" />
  <img alt="Engine" src="https://img.shields.io/badge/engine-C%2B%2B20-00599c?style=flat-square" />
  <img alt="App" src="https://img.shields.io/badge/app-Electron%20%C2%B7%20React%2019-61dafb?style=flat-square" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-non--commercial-6e7681?style=flat-square" /></a>
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#backboard">BackBoard</a> ·
  <a href="#engine">Engine</a> ·
  <a href="#writing-a-strategy">Writing a strategy</a> ·
  <a href="#building-from-source">Building from source</a>
</p>

<br/>

[![BackBoard overview](Docs/Images/overview.png)](Docs/Images/overview.png)

<p align="center"><sub>Every screenshot in this README comes from one real run: a long-only moving-average trend strategy on 7 USDT perpetuals,<br/>about 7 years of 1-hour bars with 1-minute intrabar resolution.</sub></p>

---

## Highlights

<table>
  <tr>
    <td width="33%" valign="top">
      <b>Exchange-faithful</b><br/>
      Isolated margin per position, mark-price liquidation, funding settlement, leverage brackets, taker/maker fees, quantity and notional limits, and slippage, all modelled on Binance Futures rules.
    </td>
    <td width="33%" valign="top">
      <b>Intrabar precision</b><br/>
      Magnifier bars replay each trading bar at a finer timeframe, so stops, targets and liquidations fill in the order they actually happen.
    </td>
    <td width="33%" valign="top">
      <b>Portfolio in one run</b><br/>
      Many symbols share one wallet in a single, deterministic pass. There is no stitching of per-symbol runs.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Fast</b><br/>
      A C++20 core over columnar Parquet data simulates years of minute-level data across a portfolio in seconds.
    </td>
    <td valign="top">
      <b>One-click workflow</b><br/>
      Configure, compile and run from BackBoard. Your strategy is built to a DLL with MSVC, and logs stream live.
    </td>
    <td valign="top">
      <b>Reproducible results</b><br/>
      Each run keeps its config, strategy and indicator sources, trades, indicator series and full log, so you can reopen and audit it at any time.
    </td>
  </tr>
</table>

---

## Download

Get **`BackBoard Setup 5.0.0.exe`** from the [latest release](https://github.com/Traderhs/Backtesting/releases/latest).

| Requirement | Why |
|---|---|
| Windows 10 / 11, x64 | The engine and installer are built for Windows. |
| Visual Studio 2022 with **Desktop development with C++** | BackBoard compiles your strategy with MSVC. The toolchain is found automatically through `vswhere`, or set `VCVARSALL_PATH`. |
| A clone of this repository | It is the project folder: strategies compile against the engine headers in `Includes/`. |
| Binance API key in environment variables (optional) | Only needed to refresh exchange info and leverage brackets. Bar data downloads do not need it. |

**First launch**

1. Pick your clone of this repository as the project folder. BackBoard creates `BackBoard/`, `Data/` and `Results/` inside it if they are missing.
2. In **Strategy Editor**, add symbols, then **Download** bar data, which is stored under `Data/`.
3. Select a strategy and press **Run**. BackBoard builds the DLL, runs the backtest and opens the result.

---

## BackBoard

BackBoard is the desktop workbench around the engine. Everything below runs locally against your own data.

### Strategy Editor

[![Strategy editor](Docs/Images/strategy_editor.png)](Docs/Images/strategy_editor.png)

Symbols, bar data (trading, magnifier, reference and mark price), engine settings, strategy and indicator folders, and exchange metadata are all in one place.
Changes save automatically. **Run** builds the strategy and streams the engine log into a docked panel.

### Results

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="Docs/Images/performance.png"><img src="Docs/Images/performance.png" alt="Performance metrics" /></a>
      <b>Performance metrics</b><br/>
      <sub>Long and short breakdown with capital, funding, fees, drawdown, risk-adjusted ratios, streaks and holding time.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="Docs/Images/analysis.png"><img src="Docs/Images/analysis.png" alt="Performance analysis" /></a>
      <b>Performance analysis</b><br/>
      <sub>Equity and drawdown, cumulative PnL by direction, PnL by period, rolling performance and holding-time distribution.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <a href="Docs/Images/symbol_performance.png"><img src="Docs/Images/symbol_performance.png" alt="Per-symbol performance" /></a>
      <b>Per-symbol performance</b><br/>
      <sub>Each symbol's contribution over time, switchable between metrics. Any chart opens full screen.</sub>
    </td>
    <td valign="top">
      <a href="Docs/Images/trade_list.png"><img src="Docs/Images/trade_list.png" alt="Trade list" /></a>
      <b>Trade list</b><br/>
      <sub>Every fill with entry, exit, funding, fees, PnL and running capital, virtualized for tens of thousands of trades.</sub>
    </td>
  </tr>
</table>

Any value, point or row that stands for a single trade is clickable, and opens that trade on the trade chart or in the trade list.

### Trade chart

[![Trade chart](Docs/Images/chart.png)](Docs/Images/chart.png)

Candles, volume and the strategy's own plotted indicators, with every entry and exit marked on the bar where it filled.
Data streams in as you pan, so the full history of a symbol scrolls smoothly. The time slider and calendar jump anywhere in the range.

**Timeframe switching** covers 19 timeframes from 1 minute to 1 month, whatever the strategy traded on. The screenshot shows one trade of a 1h strategy on 4h bars.
Bars are built from the data you already have, or downloaded from Binance when it is missing. Indicators are not recalculated: each bar shows the value the strategy knew when that bar closed.

### Trade filter

[![Trade filter](Docs/Images/filter.png)](Docs/Images/filter.png)

Slice a result by strategy, symbol, entry or exit name, direction, time window or any numeric field, and every screen updates together.
**Capital recalculation** replays the filtered trades on the initial balance, which answers "what if I had only traded these?".

### Run records

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="Docs/Images/config.png"><img src="Docs/Images/config.png" alt="Backtesting config" /></a>
      <b>Backtesting config</b><br/>
      <sub>The exact symbols, bar data coverage, exchange rules, funding history and engine settings of the run, plus the strategy and indicator sources it was built from.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="Docs/Images/log.png"><img src="Docs/Images/log.png" alt="Backtesting log" /></a>
      <b>Backtesting log</b><br/>
      <sub>Full engine log with level and symbol filters, plus search with match navigation, fast even for very large logs.</sub>
    </td>
  </tr>
</table>

---

## Engine

### What is simulated

- **Bar-driven execution.** Strategies run on every trading-bar close. Pending orders are checked along each bar's intrabar price path.
- **Magnifier bars.** When enabled, each trading bar is replayed through a finer bar stream (for example 1h traded, 1m replayed). This decides the order in which pending orders and liquidations trigger.
- **Mark price.** Unrealized PnL and liquidation use mark-price bars, falling back to market price where mark data is missing.
- **Isolated margin.** A symbol holds one direction at a time (no hedge mode), and all its entries form one position that shares its average entry price, margin and liquidation price. Leverage is capped by Binance leverage brackets on the combined notional.
- **Funding.** Funding is settled on schedule against isolated margin, and receive and pay counts and amounts are recorded per trade.
- **Costs.** Taker and maker fees, plus percentage or market-impact slippage (`Config::SetSlippage`).
- **Exchange limits.** Order quantity, step size and minimum notional are validated against `exchange_info.json`.
- **One strategy per run.** Strategies and indicators load as DLLs at runtime. Separate strategies are separate accounts.

### Speed

The run shown in the screenshots covered 7 symbols, about 7 years of 1h bars with 1m magnifier bars (up to 62k trading bars and 3.7M magnifier bars per symbol) and 576 trades:

| Stage | Time |
|---|---|
| Initialization | 0.05 s |
| Simulation | 0.77 s |
| Saving results | 0.23 s |

<sub>Median of 5 runs on a desktop PC with bar data already in memory: it is loaded on the first run and reused until the symbols or bar settings change. Time depends on the symbol count, date range and strategy logic.</sub>

### Using the engine directly

BackBoard drives the engine for you, but the same configuration is available as a C++ API:

```cpp
#include "Engines/Backtesting.hpp"
#include "MaTrend.hpp"  // see "Writing a strategy"

using namespace std;
using namespace backtesting::main;

int main() {
  const vector<string> symbols = {"BTCUSDT", "ETHUSDT", "SOLUSDT"};
  const string data = "D:/Dev/Backtesting/Data";

  Backtesting::SetMarketDataDirectory(data);

  Backtesting::SetConfig()
      .SetProjectDirectory("D:/Dev/Backtesting")
      .SetBacktestPeriod()          // empty = full available range
      .SetUseBarMagnifier(true);

  Backtesting::AddBarData(symbols, "1h", data + "/Continuous Klines", TRADING);
  Backtesting::AddBarData(symbols, "1m", data + "/Continuous Klines", MAGNIFIER);
  Backtesting::AddBarData(symbols, "1m", data + "/Mark Price Klines", MARK_PRICE);

  Backtesting::AddExchangeInfo(data + "/exchange_info.json");
  Backtesting::AddLeverageBracket(data + "/leverage_bracket.json");
  Backtesting::AddFundingRates(symbols, data + "/Funding Rates");

  Backtesting::AddStrategy<MaTrend>("MaTrend");
  Backtesting::RunBacktesting();
}
```

---

## Writing a strategy

A strategy is a C++ class that derives from `Strategy`, declares its indicators in the constructor and reacts to bar closes.
This is the strategy behind the screenshots (order names translated): go long when a 100-period EMA crosses above a 400-period SMA, and exit when it crosses back.

```cpp
// MaTrend.hpp
#pragma once

#include "Engines/Strategy.hpp"

class BACKTESTING_API MaTrend final : public Strategy {
 public:
  explicit MaTrend(const string& name);
  ~MaTrend() override;

  void Initialize() override;
  void ExecuteOnClose() override;
  void ExecuteAfterEntry() override;
  void ExecuteAfterExit() override;

 private:
  ExponentialMovingAverage& fast_;
  SimpleMovingAverage& slow_;

  double notional_ratio_;  // notional per entry, relative to wallet balance
  int leverage_;
};
```

```cpp
// MaTrend.cpp
#include "Engines/BarHandler.hpp"
#include "MaTrend.hpp"

MaTrend::MaTrend(const string& name)
    : Strategy(name),
      fast_(AddIndicator<ExponentialMovingAverage>(
          "EMA 100", trading_timeframe,
          Line(Rgba(255, 183, 77, 1), 2, SOLID, SIMPLE, false, 0, true), close, 100)),
      slow_(AddIndicator<SimpleMovingAverage>(
          "SMA 400", trading_timeframe,
          Line(Rgba(100, 181, 246, 1), 2, SOLID, SIMPLE, false, 0, true), close, 400)),
      notional_ratio_(0.12),
      leverage_(2) {}

MaTrend::~MaTrend() = default;

void MaTrend::Initialize() {}

void MaTrend::ExecuteOnClose() {
  // In a position: exit when the fast line falls below the slow line
  if (order->GetCurrentPositionSize() > 0) {
    if (fast_[0] < slow_[0]) {
      order->MarketExit("Trend exit", "Trend long", left_size);
    }
    return;
  }

  // Flat: enter when the fast line crosses above the slow line
  if (fast_[0] > slow_[0] && fast_[1] <= slow_[1] && close[0] > slow_[0]) {
    const auto info = engine->GetSymbolInfo(bar->GetCurrentSymbolIndex());
    const double qty = FloorToStep(engine->GetWalletBalance() * notional_ratio_ / close[0],
                                   info.GetQtyStep());

    if (qty * close[0] >= info.GetMinNotionalValue()) {
      order->MarketEntry("Trend long", Direction::LONG, qty, leverage_);
    }
  }
}

void MaTrend::ExecuteAfterEntry() {}

void MaTrend::ExecuteAfterExit() {}
```

**Rules of thumb**

- Annotate strategy and indicator classes with `BACKTESTING_API` (defined in `Includes/Engines/Export.hpp`) so they export correctly from the DLL.
- `open`, `high`, `low`, `close` and `volume` are always available. Index `[0]` is the current bar and `[1]` the previous one.
- `ExecuteAfterEntry` and `ExecuteAfterExit` are the place for protective orders, for example `order->MitExit(...)` for targets and stops.
- Plotted, non-OHLCV indicators are saved with the result and drawn on the trade chart.
- Built-in indicators are SMA, EMA, RSI, standard deviation, true range, simple and exponential ATR, highest, lowest, and constant value. Add your own by deriving from `Indicator`.

<details>
<summary><b>Example: the built-in SMA indicator</b></summary>

```cpp
// Includes/Indicators/SimpleMovingAverage.hpp
class BACKTESTING_API SimpleMovingAverage final : public Indicator {
 public:
  explicit SimpleMovingAverage(const string& name, const string& timeframe,
                               const Plot& plot, Indicator& source, double period);

 private:
  Indicator& source_;
  double double_period_;
  size_t sizet_period_;

  int count_;
  double sum_;
  bool can_calculate_;

  vector<double> buffer_;
  size_t buffer_idx_;

  void Initialize() override;
  Numeric<double> Calculate() override;
};
```

```cpp
// Sources/Cores/Indicators/SimpleMovingAverage.cpp
void SimpleMovingAverage::Initialize() {
  count_ = 0;
  sum_ = 0.0;
  can_calculate_ = false;
  ranges::fill(buffer_, 0.0);
  buffer_idx_ = 0;
}

Numeric<double> SimpleMovingAverage::Calculate() {
  const double value = source_[0];

  const double old = buffer_[buffer_idx_];
  buffer_[buffer_idx_] = value;
  buffer_idx_ = (buffer_idx_ + 1) % sizet_period_;

  sum_ += value;

  if (!can_calculate_) {
    if (count_++ < static_cast<int>(sizet_period_) - 1) {
      return NAN;  // not enough bars yet
    }
    can_calculate_ = true;
  } else {
    sum_ -= old;
  }

  return sum_ / double_period_;
}
```

</details>

---

## Project layout

| Path | Contents |
|---|---|
| `Includes/`, `Sources/Cores/` | C++ engine, built-in indicators and sample strategies |
| `Sources/Clients/` | BackBoard: Electron shell (`Electron/`), local server (`Servers/`), React app (`Apps/`) |
| `Data/` | Market data: `Continuous Klines/`, `Mark Price Klines/`, `Funding Rates/`, `exchange_info.json`, `leverage_bracket.json` |
| `Results/<YYYYMMDD_HHMMSS>/` | One folder per run |
| `BackBoard/` | Editor settings (`editor.json`), symbol logos, runtime engine binaries, and bars downloaded only for the trade chart (`Continuous Klines/`) |

<details>
<summary><b>Data contract</b></summary>

Bars are Parquet files with the columns `open_time` (epoch ms), `open`, `high`, `low`, `close`, `volume` and `close_time` (epoch ms).
Timeframes use compact strings such as `1m`, `15m`, `1h`, `4h` and `1d`.
BackBoard downloads and updates bars from Binance into this layout. Bar data folders must be inside the project folder.

</details>

<details>
<summary><b>Output contract</b></summary>

```
Results/<YYYYMMDD_HHMMSS>/
  config.json          run manifest: symbols, bar coverage, exchange and funding metadata, engine settings
  trade_list.json      every trade (UTF-8 with BOM)
  backtesting.log      full engine log
  Indicators/<name>/   plotted indicator series, split into time-ranged Parquet files
  Sources/             strategy and indicator sources the run was built from
```

When the engine runs outside BackBoard, the same files are written to `Results/<run>/BackBoard/`, and BackBoard reads either location.

</details>

---

## Building from source

**Engine:** in an x64 MSVC developer prompt, with CMake, Ninja and vcpkg (`arrow[parquet]`, `curl`, `nlohmann-json`, `openssl`, `zlib`):

```powershell
cmake --preset Release
cmake --build Builds/Release
```

This produces `Backtesting.exe` and `BacktestingCore.dll`, and copies them with their dependencies to `BackBoard/Cores` and `Sources/Clients/Bundles/Cores`.

**BackBoard:**

```powershell
cd Sources/Clients
npm install
npm run dev              # Electron app with a hot-reloading UI
npm run build:electron   # installer → Sources/Clients/Builds/Electron
```

The installer bundles the engine binaries from `Sources/Clients/Bundles/Cores`.

---

## License

Free for personal, educational and non-commercial use. Commercial use, including selling, licensing or use in a paid product or service, requires prior written permission. See [`LICENSE`](LICENSE) for the full terms.

## Contact

Commercial licensing and inquiries: `haseung.ryu.ai@gmail.com`
