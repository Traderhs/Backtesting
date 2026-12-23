// 표준 라이브러리
#include <cmath>
#include <cstdint>
#include <deque>
#include <format>

// 파일 헤더
#include "Engines/OrderHandler.hpp"

// 내부 헤더
#include "Engines/Analyzer.hpp"
#include "Engines/BarData.hpp"
#include "Engines/BarHandler.hpp"
#include "Engines/DataUtils.hpp"
#include "Engines/Engine.hpp"
#include "Engines/Exception.hpp"
#include "Engines/Order.hpp"
#include "Engines/SymbolInfo.hpp"
#include "Engines/TimeUtils.hpp"
#include "Engines/Trade.hpp"

// 네임 스페이스
namespace backtesting {
using namespace exception;
using namespace utils;
}  // namespace backtesting

namespace backtesting::order {

// 동적으로 변경가능한 경고 메세지
inline string warn_msg;

// 경고 메세지를 로깅 후 false를 리턴하는 매크로
#define WARN_AND_RET_FALSE()                              \
  LogFormattedInfo(WARN_L, warn_msg, __FILE__, __LINE__); \
  return false;

// 경고 메세지를 로깅 후 단순 리턴하는 매크로
#define WARN_AND_RET()                                    \
  LogFormattedInfo(WARN_L, warn_msg, __FILE__, __LINE__); \
  return;

// valid 검사 함수들의 리턴값을 검사하여 Invalid하면 원인과 경고 메시지를
// 로깅 후 false를 리턴하는 매크로
#define RET_FALSE_IF_INVALID(expr)                       \
  if (const optional<string>& warn = expr) {             \
    LogFormattedInfo(WARN_L, *warn, __FILE__, __LINE__); \
    WARN_AND_RET_FALSE()                                 \
  }

// valid 검사 함수들의 리턴값을 검사하여 Invalid하면 원인과 경고 메시지를
// 로깅 후 단순 리턴하는 매크로
#define RET_IF_INVALID(expr)                             \
  if (const optional<string>& warn = expr) {             \
    LogFormattedInfo(WARN_L, *warn, __FILE__, __LINE__); \
    WARN_AND_RET()                                       \
  }

OrderHandler::OrderHandler() = default;
void OrderHandler::Deleter::operator()(const OrderHandler* p) const {
  delete p;
}

BACKTESTING_API mutex OrderHandler::mutex_;
BACKTESTING_API shared_ptr<OrderHandler> OrderHandler::instance_;

shared_ptr<OrderHandler>& OrderHandler::GetOrderHandler() {
  lock_guard lock(mutex_);  // 스레드에서 안전하게 접근하기 위해 mutex 사용

  // 인스턴스가 존재하는지 확인
  if (!instance_) {
    // 인스턴스가 없으면 생성 후 저장
    instance_ = shared_ptr<OrderHandler>(new OrderHandler(), Deleter());
  }

  return instance_;
}

bool OrderHandler::AdjustLeverage(const int leverage) {
  const int symbol_idx = bar_->GetCurrentSymbolIndex();
  warn_msg = "레버리지 변경 실패";

  RET_FALSE_IF_INVALID(BaseOrderHandler::AdjustLeverage(leverage, symbol_idx))

  return true;
}

void OrderHandler::ResetOrderHandler() {
  lock_guard lock(mutex_);

  ResetBaseOrderHandler();

  if (instance_) {
    instance_.reset();
    instance_ = shared_ptr<OrderHandler>(new OrderHandler(), Deleter());
  }
}

bool OrderHandler::MarketEntry(const string& entry_name,
                               const Direction entry_direction,
                               const double order_size, const int leverage) {
  warn_msg = format("시장가 [{}] 대기 주문 실패", entry_name);
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 현재 바 혹은 다음 바 시가에서 진입할지 결정하는 플래그
  bool entry_now;

  // 바 정보 로딩
  int64_t order_time = 0;
  double order_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 진입 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 주문 시각과 주문 가격은 다음 봉의 Open Time과 Open
      order_time = next_bar.open_time;
      order_price = next_bar.open;

      entry_now = false;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 시장가 진입 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry, After Exit 전략일 시 주문 시각은 현재 바의 Open Time,
    // 주문 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    order_time = engine_->GetCurrentOpenTime();

    if (strategy_type == AFTER_ENTRY) {
      order_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      order_price = LastExitPrice();
    }

    entry_now = true;
  }

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidDirection(entry_direction))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, MARKET, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(order_price, order_size, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidLeverage(leverage, order_price, order_size, symbol_idx))

  // 주문 생성
  const auto market_entry = make_shared<Order>();
  market_entry->SetLeverage(leverage)
      .SetWbWhenEntryOrder(engine_->GetWalletBalance())
      .SetEntryName(entry_name)
      .SetEntryOrderType(MARKET)
      .SetEntryDirection(entry_direction)
      .SetEntryOrderTime(order_time)
      .SetEntryOrderPrice(order_price)
      .SetEntryOrderSize(order_size)
      .SetEntryFilledTime(order_time)
      .SetEntryFilledSize(order_size);

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(entry_name, CancelType::ENTRY, "주문 수정");

  if (entry_now) {
    // 슬리피지가 포함된 체결가
    const double slippage_filled_price = CalculateSlippagePrice(
        MARKET, entry_direction, order_price, order_size, symbol_idx);
    market_entry->SetEntryFilledPrice(slippage_filled_price);

    // 수수료
    market_entry->SetEntryFee(
        CalculateTradingFee(MARKET, slippage_filled_price, order_size));

    // 자금 관련 처리 후 체결 주문에 추가
    return FillMarketEntry(market_entry, symbol_idx, CLOSE);
  }

  // ON_CLOSE 전략에서의 시장가 진입 대기 → 실제 체결은 다음 봉의 시가
  pending_entries_[symbol_idx].push_back(market_entry);

  return true;
}

bool OrderHandler::LimitEntry(const string& entry_name,
                              const Direction entry_direction,
                              double order_price, const double order_size,
                              const int leverage) {
  warn_msg = format("지정가 [{}] 대기 주문 실패", entry_name);
  const int symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  int64_t order_time = 0;
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 진입 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 주문 시각과 기준 가격은 다음 봉의 Open Time과 Open
      order_time = next_bar.open_time;
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 지정가 진입 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시 주문 시각은 현재 바의 Open Time,
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    order_time = engine_->GetCurrentOpenTime();

    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 주문 가격을 가격 최소 단위로 반올림
  order_price =
      RoundToStep(order_price, symbol_info_[symbol_idx].GetPriceStep());

  // 주문 생성
  const auto limit_entry = make_shared<Order>();
  limit_entry->SetLeverage(leverage)
      .SetWbWhenEntryOrder(engine_->GetWalletBalance())
      .SetEntryName(entry_name)
      .SetEntryOrderType(LIMIT)
      .SetEntryDirection(entry_direction)
      .SetEntryOrderTime(order_time)
      .SetEntryOrderPrice(order_price)
      .SetEntryOrderSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidDirection(entry_direction))
  RET_FALSE_IF_INVALID(IsValidPrice(order_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidLimitOrderPrice(order_price, base_price,
                                              entry_direction, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, LIMIT, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(order_price, order_size, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidLeverage(leverage, order_price, order_size, symbol_idx))

  // 예약 증거금 계산
  const double entry_margin =
      CalculateMargin(order_price, order_size, CLOSE, symbol_idx);

  limit_entry->SetEntryMargin(entry_margin).SetLeftMargin(entry_margin);

  // 주문 가능 여부 체크
  RET_FALSE_IF_INVALID(HasEnoughBalance(engine_->GetAvailableBalance(),
                                        entry_margin, "사용 가능",
                                        "지정가 주문 마진"))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(entry_name, CancelType::ENTRY, "주문 수정");

  // 사용한 마진에 예약 증거금 증가
  engine_->IncreaseUsedMargin(entry_margin);

  // 지정가 진입 대기
  pending_entries_[symbol_idx].push_back(limit_entry);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format("지정가 [{}] 주문 (주문가 {} | 주문량 {})", entry_name,
             ToFixedString(order_price, symbol_info.GetPricePrecision()),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);
  engine_->LogBalance();

  return true;
}

bool OrderHandler::MitEntry(const string& entry_name,
                            const Direction entry_direction, double touch_price,
                            const double order_size, const int leverage) {
  warn_msg = format("MIT [{}] 대기 주문 실패", entry_name);
  const int symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 진입 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 기준 가격은 다음 봉의 Open
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 MIT 진입 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 터치 가격을 가격 최소 단위로 반올림
  touch_price =
      RoundToStep(touch_price, symbol_info_[symbol_idx].GetPriceStep());

  // 주문 생성
  const auto mit_entry = make_shared<Order>();
  mit_entry->SetLeverage(leverage)
      .SetWbWhenEntryOrder(engine_->GetWalletBalance())
      .SetEntryName(entry_name)
      .SetEntryOrderType(MIT)
      .SetEntryDirection(entry_direction)
      .SetEntryTouchPrice(touch_price)
      .SetEntryTouchDirection(IsGreaterOrEqual(touch_price, base_price) ? LONG
                                                                        : SHORT)
      .SetEntryOrderSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidDirection(entry_direction))
  RET_FALSE_IF_INVALID(IsValidPrice(touch_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, MIT, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(touch_price, order_size, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidLeverage(leverage, touch_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(entry_name, CancelType::ENTRY, "주문 수정");

  // MIT 진입 터치 대기
  pending_entries_[symbol_idx].push_back(mit_entry);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format("MIT [{}] 대기 주문 (터치가 {} | 주문량 {})", entry_name,
             ToFixedString(touch_price, symbol_info.GetPricePrecision()),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

bool OrderHandler::LitEntry(const string& entry_name,
                            const Direction entry_direction, double touch_price,
                            double order_price, const double order_size,
                            const int leverage) {
  warn_msg = format("LIT [{}] 대기 주문 실패", entry_name);
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 진입 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 기준 가격은 다음 봉의 Open
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 LIT 진입 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 터치 가격과 주문 가격을 가격 최소 단위로 반올림
  const auto tick_size = symbol_info_[symbol_idx].GetPriceStep();
  touch_price = RoundToStep(touch_price, tick_size);
  order_price = RoundToStep(order_price, tick_size);

  // 주문 생성
  const auto lit_entry = make_shared<Order>();
  lit_entry->SetLeverage(leverage)
      .SetWbWhenEntryOrder(engine_->GetWalletBalance())
      .SetEntryName(entry_name)
      .SetEntryOrderType(LIT)
      .SetEntryDirection(entry_direction)
      .SetEntryTouchPrice(touch_price)
      .SetEntryTouchDirection(IsGreaterOrEqual(touch_price, base_price) ? LONG
                                                                        : SHORT)
      .SetEntryOrderPrice(order_price)
      .SetEntryOrderSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidDirection(entry_direction))
  RET_FALSE_IF_INVALID(IsValidPrice(touch_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPrice(order_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidLimitOrderPrice(order_price, touch_price,
                                              entry_direction, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, LIT, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(order_price, order_size, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidLeverage(leverage, order_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(entry_name, CancelType::ENTRY, "주문 수정");

  // LIT 진입 터치 대기
  pending_entries_[symbol_idx].push_back(lit_entry);

  const auto& symbol_info = symbol_info_[symbol_idx];
  const auto price_precision = symbol_info.GetPricePrecision();
  LogFormattedInfo(
      INFO_L,
      format("LIT [{}] 대기 주문 (터치가 {} | 주문가 {} | 주문량 {})",
             entry_name, ToFixedString(touch_price, price_precision),
             ToFixedString(order_price, price_precision),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

bool OrderHandler::TrailingEntry(const string& entry_name,
                                 const Direction entry_direction,
                                 double touch_price, const double trail_point,
                                 const double order_size, const int leverage) {
  warn_msg = format("트레일링 [{}] 대기 주문 실패", entry_name);
  const int symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 진입 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 기준 가격은 다음 봉의 Open
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 트레일링 진입 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 터치 가격을 가격 최소 단위로 반올림
  touch_price =
      RoundToStep(touch_price, symbol_info_[symbol_idx].GetPriceStep());

  // 주문 생성
  const auto trailing_entry = make_shared<Order>();
  trailing_entry->SetLeverage(leverage)
      .SetWbWhenEntryOrder(engine_->GetWalletBalance())
      .SetEntryName(entry_name)
      .SetEntryOrderType(TRAILING)
      .SetEntryDirection(entry_direction)
      .SetEntryTouchPrice(touch_price)
      .SetEntryTouchDirection(IsGreaterOrEqual(touch_price, base_price) ? LONG
                                                                        : SHORT)
      .SetEntryTrailPoint(trail_point)
      .SetEntryOrderSize(order_size);

  // touch_price가 0이면 다음 시가부터 최고저가 추적을 시작
  if (IsEqual(touch_price, 0.0)) {
    trailing_entry->SetEntryExtremePrice(base_price);
  }

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidDirection(entry_direction))
  RET_FALSE_IF_INVALID(IsValidTrailingTouchPrice(touch_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidTrailPoint(trail_point, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, TRAILING, symbol_idx))

  double start_price;
  if (IsEqual(touch_price, 0.0)) {
    start_price = base_price;
  } else {
    start_price = touch_price;
  }

  const double target_price =  // 가장 불리한 진입가로 검사
      entry_direction == LONG ? start_price + trail_point
                              : start_price - trail_point;

  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(target_price, order_size, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidLeverage(leverage, target_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(entry_name, CancelType::ENTRY, "주문 수정");

  // 트레일링 진입 터치 대기
  pending_entries_[symbol_idx].push_back(trailing_entry);

  const auto& symbol_info = symbol_info_[symbol_idx];
  const auto price_precision = symbol_info.GetPricePrecision();
  LogFormattedInfo(
      INFO_L,
      format("트레일링 [{}] 대기 주문 (터치가 {} | "
             "트레일 포인트 {} | 주문량 {})",
             entry_name, ToFixedString(touch_price, price_precision),
             ToFixedString(trail_point, price_precision),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

bool OrderHandler::MarketExit(const string& exit_name,
                              const string& target_name, double order_size) {
  warn_msg = format("시장가 [{}] 대기 주문 실패", exit_name);
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 현재 바 혹은 다음 바 시가에서 청산할지 결정하는 플래그
  bool exit_now;

  // 바 정보 로딩
  int64_t order_time = 0;
  double order_price = 0.0;

  // 바 종가에 시장가 청산하도록 만드는 람다 함수
  const auto market_exit_on_close = [&] {
    const auto& current_bar =
        bar_->GetBarData(bar_->GetCurrentBarDataType(),
                         bar_->GetCurrentReferenceTimeframe())
            ->GetBar(symbol_idx, bar_->GetCurrentBarIndex());

    order_time = current_bar.close_time;
    order_price = current_bar.close;

    exit_now = true;
  };

  // 청산 시각 및 청산 가격을 결정
  // 해당 심볼의 트레이딩이 끝나지 않았다면 세부 로직에 따라 처리.
  // 끝났다면 종가에 청산.
  if (!engine_->IsTradingEnded(symbol_idx)) {
    // 리버스 청산일 시 주문 시각과 주문 가격은 현재 봉의 Open Time과
    // 리버스 목표 진입 주문의 진입 주문 가격
    if (is_reverse_exit_) {
      order_time = engine_->GetCurrentOpenTime();
      order_price = reverse_exit_price_;

      exit_now = true;
    } else if (const auto& strategy_type = engine_->GetCurrentStrategyType();
               strategy_type == ON_CLOSE) {
      const auto& bar_data = bar_->GetBarData(
          bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

      // 현재 바가 마지막 바가 아닐 때만 청산 대기 주문 가능
      if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
          current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
        const auto& next_bar =
            bar_data->GetBar(symbol_idx, current_bar_idx + 1);

        // On Close 전략일 시 주문 시각과 주문 가격은 다음 봉의 Open Time과 Open
        order_time = next_bar.open_time;
        order_price = next_bar.open;

        exit_now = false;
      } else {
        // 현재 바가 마지막 바인 경우 현재 바 종가에 청산
        market_exit_on_close();
      }
    } else {
      // After Entry, After Exit 전략일 시 주문 시각은 현재 바의 Open Time,
      // 주문 가격은 마지막 진입 가격 혹은 마지막 청산 가격
      order_time = engine_->GetCurrentOpenTime();

      if (strategy_type == AFTER_ENTRY) {
        order_price = LastEntryPrice();
      } else if (strategy_type == AFTER_EXIT) {
        order_price = LastExitPrice();
      }

      exit_now = true;
    }
  } else [[unlikely]] {
    // 해당 심볼의 트레이딩이 끝나고 전량 청산은 바 종가에서 시장가 청산
    market_exit_on_close();
  }

  // 원본 진입 주문 찾기
  shared_ptr<Order> entry_order;
  int entry_order_idx;

  if (const auto& result = FindFilledEntryOrder(target_name, symbol_idx)) {
    const auto& [order, index] = *result;
    entry_order = order;
    entry_order_idx = index;
  } else [[unlikely]] {
    // 원본 진입 주문을 찾지 못하면 청산 실패
    LogFormattedInfo(
        WARN_L, format("원본 진입 주문 [{}] 미존재로 청산 불가", target_name),
        __FILE__, __LINE__);

    WARN_AND_RET_FALSE()
  }

  // 시장가에서 주문 가격은 항상 바 데이터 가격이므로 틱 사이즈로 조정 불필요

  // 총 청산 주문 수량이 진입 체결 수량보다 크지 않게 조정
  order_size = GetAdjustedExitSize(order_size, entry_order, symbol_idx);

  // 청산 주문 생성
  const auto market_exit = make_shared<Order>(*entry_order);
  market_exit->SetExitName(exit_name)
      .SetExitOrderType(MARKET)
      .SetExitDirection(market_exit->GetEntryDirection() == LONG ? SHORT : LONG)
      .SetExitOrderTime(order_time)
      .SetExitOrderPrice(order_price)
      .SetExitOrderSize(order_size)
      .SetExitFilledTime(order_time)
      .SetExitFilledSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidExitName(exit_name))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, MARKET, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(order_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(exit_name, CancelType::EXIT, "주문 수정");

  if (exit_now) {
    // 슬리피지가 포함된 체결가
    const double slippage_filled_price =
        CalculateSlippagePrice(MARKET, market_exit->GetExitDirection(),
                               order_price, order_size, symbol_idx);
    market_exit->SetExitFilledPrice(slippage_filled_price);

    // 수수료
    market_exit->SetExitFee(
        CalculateTradingFee(MARKET, slippage_filled_price, order_size));

    // 원본 진입 주문에 청산 체결 수량 추가
    const double total_exit_filled_size =
        entry_order->GetExitFilledSize() + order_size;
    entry_order->SetExitFilledSize(total_exit_filled_size);

    // 원본 진입 주문의 청산 체결 수량이 진입 체결 수량과 같으면
    // filled_entries에서 삭제
    if (IsEqual(total_exit_filled_size, entry_order->GetEntryFilledSize())) {
      auto& filled_entries = filled_entries_[symbol_idx];
      filled_entries.erase(filled_entries.begin() + entry_order_idx);

      // 같은 진입 이름을 목표로 하는 청산 대기 주문 취소
      // 여러 주문이 삭제될 수 있으므로 역순으로 순회
      auto& pending_exits = pending_exits_[symbol_idx];
      for (int order_idx = static_cast<int>(pending_exits.size()) - 1;
           order_idx >= 0; order_idx--) {
        // 참조로 받으므로 객체 삭제 시 로딩 불가하므로 참조 카운트 증가
        if (const auto pending_exit = pending_exits[order_idx];
            target_name == pending_exit->GetEntryName()) {
          // 청산 대기 주문은 예약 증거금이 필요하지 않기 때문에 삭제만 함
          pending_exits.erase(pending_exits.begin() + order_idx);

          LogFormattedInfo(
              INFO_L,
              format("{} [{}] 주문 취소 (원본 진입 전량 청산)",
                     Order::OrderTypeToString(pending_exit->GetExitOrderType()),
                     pending_exit->GetExitName()),
              __FILE__, __LINE__);
        }
      }
    }

    // 자금, 통계 업데이트
    ExecuteExit(market_exit, symbol_idx);
  } else {
    // ON_CLOSE 전략에서의 시장가 청산 대기 → 실제 체결은 다음 봉의 시가
    pending_exits_[symbol_idx].push_back(market_exit);
  }

  return true;
}

bool OrderHandler::LimitExit(const string& exit_name, const string& target_name,
                             double order_price, double order_size) {
  warn_msg = format("지정가 [{}] 대기 주문 실패", exit_name);
  const int symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  int64_t order_time = 0;
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 청산 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 주문 시각과 주문 가격은 다음 봉의 Open Time과 Open
      order_time = next_bar.open_time;
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 지정가 청산 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시 주문 시각은 현재 바의 Open Time,
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    order_time = engine_->GetCurrentOpenTime();

    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 원본 진입 주문 찾기
  shared_ptr<Order> entry_order;

  if (const auto& result = FindFilledEntryOrder(target_name, symbol_idx)) {
    entry_order = result->first;
  } else [[unlikely]] {
    // 원본 진입 주문을 찾지 못하면 청산 실패
    LogFormattedInfo(
        WARN_L, format("원본 진입 주문 [{}] 미존재로 청산 불가", target_name),
        __FILE__, __LINE__);

    WARN_AND_RET_FALSE()
  }

  // 주문 가격을 가격 최소 단위로 반올림
  order_price =
      RoundToStep(order_price, symbol_info_[symbol_idx].GetPriceStep());

  // 총 청산 주문 수량이 진입 체결 수량보다 크지 않게 조정
  order_size = GetAdjustedExitSize(order_size, entry_order, symbol_idx);

  // 청산 주문 생성
  const auto limit_exit = make_shared<Order>(*entry_order);
  limit_exit->SetExitName(exit_name)
      .SetExitOrderType(LIMIT)
      .SetExitDirection(limit_exit->GetEntryDirection() == LONG ? SHORT : LONG)
      .SetExitOrderTime(order_time)
      .SetExitOrderPrice(order_price)
      .SetExitOrderSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidExitName(exit_name))
  RET_FALSE_IF_INVALID(IsValidPrice(order_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidLimitOrderPrice(
      order_price, base_price, limit_exit->GetExitDirection(), symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, LIMIT, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(order_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(exit_name, CancelType::EXIT, "주문 수정");

  // 대기 중인 청산에 추가
  pending_exits_[symbol_idx].push_back(limit_exit);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format("지정가 [{}] 대기 주문 (주문가 {} | 주문량 {})", exit_name,
             ToFixedString(order_price, symbol_info.GetPricePrecision()),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

bool OrderHandler::MitExit(const string& exit_name, const string& target_name,
                           double touch_price, double order_size) {
  warn_msg = format("MIT [{}] 대기 주문 실패", exit_name);
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 청산 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 기준 가격은 다음 봉의 Open
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 MIT 청산 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 원본 진입 주문 찾기
  shared_ptr<Order> entry_order;

  if (const auto& result = FindFilledEntryOrder(target_name, symbol_idx)) {
    entry_order = result->first;
  } else [[unlikely]] {
    // 원본 진입 주문을 찾지 못하면 청산 실패
    LogFormattedInfo(
        WARN_L, format("원본 진입 주문 [{}] 미존재로 청산 불가", target_name),
        __FILE__, __LINE__);

    WARN_AND_RET_FALSE()
  }

  // 터치 가격을 가격 최소 단위로 반올림
  touch_price =
      RoundToStep(touch_price, symbol_info_[symbol_idx].GetPriceStep());

  // 총 청산 주문 수량이 진입 체결 수량보다 크지 않게 조정
  order_size = GetAdjustedExitSize(order_size, entry_order, symbol_idx);

  // 청산 주문 생성
  const auto mit_exit = make_shared<Order>(*entry_order);
  mit_exit->SetExitName(exit_name)
      .SetExitOrderType(MIT)
      .SetExitDirection(mit_exit->GetEntryDirection() == LONG ? SHORT : LONG)
      .SetExitTouchPrice(touch_price)
      .SetExitTouchDirection(IsGreaterOrEqual(touch_price, base_price) ? LONG
                                                                       : SHORT)
      .SetExitOrderSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidExitName(exit_name))
  RET_FALSE_IF_INVALID(IsValidPrice(touch_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, MIT, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(touch_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(exit_name, CancelType::EXIT, "주문 수정");

  // 대기 중인 청산에 추가
  pending_exits_[symbol_idx].push_back(mit_exit);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format("MIT [{}] 대기 주문 (터치가 {} | 주문량 {})", exit_name,
             ToFixedString(touch_price, symbol_info.GetPricePrecision()),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

bool OrderHandler::LitExit(const string& exit_name, const string& target_name,
                           double touch_price, double order_price,
                           double order_size) {
  warn_msg = format("LIT [{}] 대기 주문 실패", exit_name);
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 청산 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 기준 가격은 다음 봉의 Open
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 LIT 청산 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 원본 진입 주문 찾기
  shared_ptr<Order> entry_order;

  if (const auto& result = FindFilledEntryOrder(target_name, symbol_idx)) {
    entry_order = result->first;
  } else [[unlikely]] {
    // 원본 진입 주문을 찾지 못하면 청산 실패
    LogFormattedInfo(
        WARN_L, format("원본 진입 주문 [{}] 미존재로 청산 불가", target_name),
        __FILE__, __LINE__);

    WARN_AND_RET_FALSE()
  }

  // 터치 가격과 주문 가격을 가격 최소 단위로 반올림
  const auto tick_size = symbol_info_[symbol_idx].GetPriceStep();
  touch_price = RoundToStep(touch_price, tick_size);
  order_price = RoundToStep(order_price, tick_size);

  // 총 청산 주문 수량이 진입 체결 수량보다 크지 않게 조정
  order_size = GetAdjustedExitSize(order_size, entry_order, symbol_idx);

  // 청산 주문 생성
  const auto lit_exit = make_shared<Order>(*entry_order);
  lit_exit->SetExitName(exit_name)
      .SetExitOrderType(LIT)
      .SetExitDirection(lit_exit->GetEntryDirection() == LONG ? SHORT : LONG)
      .SetExitTouchPrice(touch_price)
      .SetExitTouchDirection(IsGreaterOrEqual(touch_price, base_price) ? LONG
                                                                       : SHORT)
      .SetExitOrderPrice(order_price)
      .SetExitOrderSize(order_size);

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidExitName(exit_name))
  RET_FALSE_IF_INVALID(IsValidPrice(touch_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPrice(order_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidLimitOrderPrice(
      order_price, touch_price, lit_exit->GetExitDirection(), symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, LIT, symbol_idx))
  RET_FALSE_IF_INVALID(
      IsValidNotionalValue(order_price, order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(exit_name, CancelType::EXIT, "주문 수정");

  // 대기 중인 청산에 추가
  pending_exits_[symbol_idx].push_back(lit_exit);

  const auto& symbol_info = symbol_info_[symbol_idx];
  const auto price_precision = symbol_info.GetPricePrecision();
  LogFormattedInfo(
      INFO_L,
      format("LIT [{}] 대기 주문 (터치가 {} | 주문가 {} | 주문량 {})",
             exit_name, ToFixedString(touch_price, price_precision),
             ToFixedString(order_price, price_precision),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

bool OrderHandler::TrailingExit(const string& exit_name,
                                const string& target_name, double touch_price,
                                const double trail_point, double order_size) {
  warn_msg = format("트레일링 [{}] 대기 주문 실패", exit_name);
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 바 정보 로딩
  double base_price = 0.0;

  if (const auto& strategy_type = engine_->GetCurrentStrategyType();
      strategy_type == ON_CLOSE) {
    const auto& bar_data = bar_->GetBarData(
        bar_->GetCurrentBarDataType(), bar_->GetCurrentReferenceTimeframe());

    // 현재 바가 마지막 바가 아닐 때만 청산 대기 주문 가능
    if (const auto current_bar_idx = bar_->GetCurrentBarIndex();
        current_bar_idx < bar_data->GetNumBars(symbol_idx) - 1) {
      const auto& next_bar = bar_data->GetBar(symbol_idx, current_bar_idx + 1);

      // On Close 전략일 시 기준 가격은 다음 봉의 Open
      base_price = next_bar.open;
    } else [[unlikely]] {
      LogFormattedInfo(WARN_L, "마지막 바에서 트레일링 청산 대기 주문 불가",
                       __FILE__, __LINE__);

      WARN_AND_RET_FALSE()
    }
  } else {
    // After Entry 혹은 After Exit 전략일 시
    // 기준 가격은 마지막 진입 가격 혹은 마지막 청산 가격
    if (strategy_type == AFTER_ENTRY) {
      base_price = LastEntryPrice();
    } else if (strategy_type == AFTER_EXIT) {
      base_price = LastExitPrice();
    }
  }

  // 원본 진입 주문 찾기
  shared_ptr<Order> entry_order;

  if (const auto& result = FindFilledEntryOrder(target_name, symbol_idx)) {
    entry_order = result->first;
  } else [[unlikely]] {
    // 원본 진입 주문을 찾지 못하면 청산 실패
    LogFormattedInfo(
        WARN_L, format("원본 진입 주문 [{}] 미존재로 청산 불가", target_name),
        __FILE__, __LINE__);

    WARN_AND_RET_FALSE()
  }

  // 터치 가격을 가격 최소 단위로 반올림
  touch_price =
      RoundToStep(touch_price, symbol_info_[symbol_idx].GetPriceStep());

  // 총 청산 주문 수량이 진입 체결 수량보다 크지 않게 조정
  order_size = GetAdjustedExitSize(order_size, entry_order, symbol_idx);

  // 청산 주문 생성
  const auto trailing_exit = make_shared<Order>(*entry_order);
  trailing_exit->SetExitName(exit_name)
      .SetExitOrderType(TRAILING)
      .SetExitDirection(trailing_exit->GetEntryDirection() == LONG ? SHORT
                                                                   : LONG)
      .SetExitTouchPrice(touch_price)
      .SetExitTouchDirection(IsGreaterOrEqual(touch_price, base_price) ? LONG
                                                                       : SHORT)
      .SetExitTrailPoint(trail_point)
      .SetExitOrderSize(order_size);

  // touch_price가 0이면 다음 시가부터 최고저가 추적을 시작
  if (IsEqual(touch_price, 0.0)) {
    trailing_exit->SetExitExtremePrice(base_price);
  }

  // 유효성 검사
  RET_FALSE_IF_INVALID(IsValidExitName(exit_name))
  RET_FALSE_IF_INVALID(IsValidTrailingTouchPrice(touch_price, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidTrailPoint(trail_point, symbol_idx))
  RET_FALSE_IF_INVALID(IsValidPositionSize(order_size, TRAILING, symbol_idx))

  double start_price;
  if (IsEqual(touch_price, 0.0)) {
    start_price = base_price;
  } else {
    start_price = touch_price;
  }

  RET_FALSE_IF_INVALID(IsValidNotionalValue(  // 가장 불리한 청산가로 검사
      trailing_exit->GetExitDirection() == LONG ? start_price + trail_point
                                                : start_price - trail_point,
      order_size, symbol_idx))

  // 해당 주문과 같은 이름의 대기 주문이 있으면 취소 (주문 수정)
  Cancel(exit_name, CancelType::EXIT, "주문 수정");

  // 대기 중인 청산에 추가
  pending_exits_[symbol_idx].push_back(trailing_exit);

  const auto& symbol_info = symbol_info_[symbol_idx];
  const auto price_precision = symbol_info.GetPricePrecision();
  LogFormattedInfo(
      INFO_L,
      format("트레일링 [{}] 대기 주문 (터치가 {} | "
             "트레일 포인트 {} | 주문량 {})",
             exit_name, ToFixedString(touch_price, price_precision),
             ToFixedString(trail_point, price_precision),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);

  return true;
}

double OrderHandler::GetLeftMargin(const string& entry_name) const {
  if (const auto& result =
          FindFilledEntryOrder(entry_name, bar_->GetCurrentSymbolIndex())) {
    return result->first->GetLeftMargin();
  }

  return 0.0;
}

bool OrderHandler::IncreaseMargin(const string& entry_name,
                                  const double increase_margin) {
  if (IsLessOrEqual(increase_margin, 0.0)) {
    warn_msg =
        format("[{}] 마진 추가 실패 (지정된 증가 마진이 [{}]이(가) 0 이하)",
               entry_name, FormatDollar(increase_margin, true));

    WARN_AND_RET_FALSE()
  }

  const int symbol_idx = bar_->GetCurrentSymbolIndex();
  auto& filled_entries = filled_entries_[symbol_idx];

  const auto it = ranges::find_if(
      filled_entries, [&entry_name](const shared_ptr<Order>& filled_entry) {
        return filled_entry->GetEntryName() == entry_name;
      });

  if (it == filled_entries.end()) {
    warn_msg =
        format("[{}] 마진 추가 실패 (체결된 진입 주문 없음)", entry_name);

    WARN_AND_RET_FALSE()
  }

  RET_FALSE_IF_INVALID(HasEnoughBalance(engine_->GetAvailableBalance(),
                                        increase_margin, "사용 가능",
                                        "추가 마진"))

  // 자금 사용 업데이트
  engine_->IncreaseUsedMargin(increase_margin);

  const auto& filled_entry = *it;
  const auto old_left_margin = filled_entry->GetLeftMargin();
  const auto old_liquidation_price = filled_entry->GetLiquidationPrice();

  // 진입 주문 및 청산 대기 주문의 진입 마진 재설정
  filled_entry->SetEntryMargin(filled_entry->GetEntryMargin() + increase_margin)
      .SetLeftMargin(old_left_margin + increase_margin);

  for (const auto& pending_exit : pending_exits_[symbol_idx]) {
    if (pending_exit->GetEntryName() == entry_name) {
      pending_exit->SetEntryMargin(pending_exit->GetEntryMargin() +
                                   increase_margin);
    }
  }

  // 추가된 마진은 포지션 전체가 공유하므로 잔여 마진, 강제 청산 가격 재계산
  MergeFilledEntries(symbol_idx);

  const auto price_precision = symbol_info_[symbol_idx].GetPricePrecision();
  LogFormattedInfo(
      INFO_L,
      format(
          "[{}] 마진 추가 (추가된 마진 {} | 할당 마진 {} → {} | 강제 청산 "
          "가격 {} → {})",
          entry_name, FormatDollar(increase_margin, true),
          FormatDollar(old_left_margin, true),
          FormatDollar(filled_entry->GetLeftMargin(), true),
          ToFixedString(old_liquidation_price, price_precision),
          ToFixedString(filled_entry->GetLiquidationPrice(), price_precision)),
      __FILE__, __LINE__);

  engine_->LogBalance();

  return true;
}

void OrderHandler::CancelAll(const string& cancellation_reason) {
  const auto symbol_idx = bar_->GetCurrentSymbolIndex();

  // 루프 중간에 주문이 삭제되므로 역순으로 순회
  const auto& pending_entries = pending_entries_[symbol_idx];
  for (int order_idx = static_cast<int>(pending_entries.size()) - 1;
       order_idx >= 0; order_idx--) {
    Cancel(pending_entries[order_idx]->GetEntryName(), CancelType::ENTRY,
           cancellation_reason);
  }

  const auto& pending_exits = pending_exits_[symbol_idx];
  for (int order_idx = static_cast<int>(pending_exits.size()) - 1;
       order_idx >= 0; order_idx--) {
    Cancel(pending_exits[order_idx]->GetExitName(), CancelType::EXIT,
           cancellation_reason);
  }
}

void OrderHandler::CloseAll() {
  const auto original_strategy_type = engine_->GetCurrentStrategyType();

  // 다음 바 시가에서 청산시키기 위하여 ON_CLOSE 전략으로 일시 설정
  engine_->SetCurrentStrategyType(ON_CLOSE);

  // 트레이딩이 끝나면 바로 청산되어 순회 중 진입이 삭제되므로 복사본을 순회
  const auto filled_entries = filled_entries_[bar_->GetCurrentSymbolIndex()];

  // 같은 청산 이름의 대기 주문은 서로 취소되므로 진입마다 다른 이름 사용
  int exit_count = 0;
  for (const auto& filled_entry : filled_entries) {
    exit_count++;
    MarketExit(
        exit_count == 1 ? "전량 청산" : format("전량 청산 {}", exit_count),
        filled_entry->GetEntryName(),
        filled_entry->GetEntryFilledSize() - filled_entry->GetExitFilledSize());
  }

  engine_->SetCurrentStrategyType(original_strategy_type);
}

bool OrderHandler::HasFilledEntryOrder(const string& entry_name) const {
  // 현재 심볼의 체결된 진입들 순회
  // entry_name과 같은 이름의 진입이 있으면 true를 반환
  return ranges::any_of(filled_entries_[bar_->GetCurrentSymbolIndex()],
                        [&](const shared_ptr<Order>& filled_entry) {
                          return filled_entry->GetEntryName() == entry_name;
                        });
}

size_t OrderHandler::CountEntryOrder(
    const unordered_set<string>& entry_names) const {
  size_t count = 0;

  for (const auto& filled_entry :
       filled_entries_[bar_->GetCurrentSymbolIndex()]) {
    if (entry_names.contains(filled_entry->GetEntryName())) {
      ++count;
    }
  }

  return count;
}

void OrderHandler::CheckLiquidation(const BarDataType market_bar_data_type,
                                    const int symbol_idx, const double price,
                                    const PriceType price_type) {
  for (const auto& filled_entry : filled_entries_[symbol_idx]) {
    const auto liquidation_price = filled_entry->GetLiquidationPrice();

    // 매수 진입 → 현재 가격이 강제 청산 가격과 같거나 밑일 때
    // 매도 진입 → 현재 가격이 강제 청산 가격과 같거나 위일 때
    if (const auto entry_direction = filled_entry->GetEntryDirection();
        (entry_direction == LONG && IsLessOrEqual(price, liquidation_price)) ||
        (entry_direction == SHORT &&
         IsGreaterOrEqual(price, liquidation_price))) {
      // 실제 시장 가격 찾기
      const auto& market_bar_data = market_bar_data_type == TRADING
                                        ? engine_->trading_bar_data_
                                        : engine_->magnifier_bar_data_;
      double fill_price = NAN;

      // 마크 가격과 시장 가격이 다르기 때문에 실제 시장 체결 가격으로 조정 필요
      // ex) Mark High에서 LP까지의 차이 == Market High에서 LP까지의 차이
      switch (price_type) {
        case OPEN: {
          // 시가에서의 강제 청산은 갭 때문이므로 체결 가격은 시가 그 자체
          fill_price =
              market_bar_data->GetBar(symbol_idx, bar_->GetCurrentBarIndex())
                  .open;
          break;
        }

        case HIGH: {
          // 마크 고가에서 청산 가격까지의 차이를 구하여 실제 시장 가격에서 조정
          fill_price =
              market_bar_data->GetBar(symbol_idx, bar_->GetCurrentBarIndex())
                  .high -
              fabs(price - liquidation_price);
          break;
        }

        case LOW: {
          // 청산 가격에서 마크 저가까지의 차이를 구하여 실제 시장 가격에서 조정
          fill_price =
              market_bar_data->GetBar(symbol_idx, bar_->GetCurrentBarIndex())
                  .low +
              fabs(liquidation_price - price);
          break;
        }

        case CLOSE: {
          fill_price =
              market_bar_data->GetBar(symbol_idx, bar_->GetCurrentBarIndex())
                  .close;
          break;
        }
      }

      // 체결된 진입을 넣음에 주의
      should_fill_orders_.push_back(
          FillInfo{filled_entry, OrderSignal::LIQUIDATION, fill_price});

      // 강제 청산 가격은 모든 진입이 공유하므로 한 번만 추가하고,
      // 체결 시 포지션 전체를 강제 청산
      return;
    }
  }
}

void OrderHandler::CheckPendingExits(const int symbol_idx, const double price,
                                     const PriceType price_type) {
  for (const auto& pending_exit : pending_exits_[symbol_idx]) {
    // 주문 타입별로 조건이 만족되면 체결해야 하는 청산 주문 목록에 주문을 추가
    switch (pending_exit->GetExitOrderType()) {
      case MARKET: {
        // 시장가 대기 주문은 주문 시각(다음 트레이딩 바의 Open Time) 이후의
        // 시가에서만 체결 가능
        //
        // ON_CLOSE 주문은 항상 조건을 만족하지만, AFTER 전략의 CloseAll은
        // 바 진행 중에 주문하므로 다음 트레이딩 바까지 대기
        if (price_type == OPEN && engine_->GetCurrentOpenTime() >=
                                      pending_exit->GetExitOrderTime()) {
          should_fill_orders_.push_back(
              FillInfo{pending_exit, OrderSignal::EXIT, price});
        }

        continue;
      }

      case LIMIT: {
        if (const auto& order_info =
                CheckPendingLimitExit(pending_exit, price)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      case MIT: {
        if (const auto& order_info =
                CheckPendingMitExit(pending_exit, price, price_type)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      case LIT: {
        if (const auto& order_info = CheckPendingLitExit(
                pending_exit, symbol_idx, price, price_type)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      case TRAILING: {
        if (const auto& order_info =
                CheckPendingTrailingExit(pending_exit, price, price_type)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      [[unlikely]] case ORDER_NONE: {
        logger_->Log(
            ERROR_L,
            "청산 대기 주문의 체결을 확인하는 중 엔진 오류가 발생했습니다.",
            __FILE__, __LINE__, true);

        throw runtime_error("주문 유형은 ORDER_NONE으로 지정할 수 없습니다.");
      }
    }
  }
}

void OrderHandler::CheckPendingEntries(const int symbol_idx, const double price,
                                       const PriceType price_type) {
  const auto& pending_entries = pending_entries_[symbol_idx];
  for (int order_idx = 0; order_idx < pending_entries.size(); order_idx++) {
    // 주문 타입별로 조건이 만족되면 체결해야 하는 진입 주문 목록에 주문을 추가
    switch (const auto& pending_entry = pending_entries[order_idx];
            pending_entry->GetEntryOrderType()) {
      case MARKET: {
        // 시장가 대기 주문은 ON_CLOSE 주문에서만 생기므로,
        // 이 함수에 들어온 타이밍은 무조건 시가이기 때문에 즉시 체결 가능
        // 체결 가격은 시장가 정의에 따라 시가로 결정
        should_fill_orders_.push_back(
            FillInfo{pending_entry, OrderSignal::ENTRY, price});

        continue;
      }

      case LIMIT: {
        if (const auto& order_info =
                CheckPendingLimitEntry(pending_entry, price)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      case MIT: {
        if (const auto& order_info =
                CheckPendingMitEntry(pending_entry, price, price_type)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      case LIT: {
        if (const auto& order_info = CheckPendingLitEntry(
                pending_entry, order_idx, symbol_idx, price, price_type)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      case TRAILING: {
        if (const auto& order_info =
                CheckPendingTrailingEntry(pending_entry, price, price_type)) {
          should_fill_orders_.push_back(*order_info);
        }

        continue;
      }

      [[unlikely]] case ORDER_NONE: {
        logger_->Log(
            ERROR_L,
            "진입 대기 주문의 체결을 확인하는 중 엔진 오류가 발생했습니다.",
            __FILE__, __LINE__, true);

        throw runtime_error("주문 유형은 ORDER_NONE으로 지정할 수 없습니다.");
      }
    }
  }
}

void OrderHandler::FillOrder(const FillInfo& order_info, const int symbol_idx,
                             const PriceType price_type) {
  switch (const auto& [order, order_signal, fill_price] = order_info;
          order_signal) {
    case OrderSignal::LIQUIDATION: {
      // ※ 강제 청산의 order는 CheckLiquidation에서 filled_entry에 있는
      //    체결된 진입을 추가함 (강제 청산은 대기 주문이 없기 때문에)

      // 1. 먼저 다른 주문에서 원본 진입 주문을 청산했으면
      //    강제 청산의 의미가 없으므로 체결하지 않음
      //    (AFTER 전략이 같은 이름으로 다시 진입했을 수도 있으므로
      //     이름이 아닌 주문 자체를 비교)
      if (const auto& target_entry_order =
              FindFilledEntryOrder(order->GetEntryName(), symbol_idx);
          target_entry_order && target_entry_order->first == order) {
        // 같은 심볼의 진입들은 하나의 포지션이므로 함께 강제 청산
        // (체결 중 진입이 삭제되므로 복사본을 순회)
        const auto filled_entries = filled_entries_[symbol_idx];
        for (const auto& filled_entry : filled_entries) {
          FillLiquidation(filled_entry, "강제 청산 (청산가)", symbol_idx,
                          fill_price);
        }
      }

      return;
    }

    case OrderSignal::EXIT: {
      // ※ 청산의 order는 청산 대기 주문 그자체

      // 1. 먼저 다른 주문에서 원본 진입 주문을 청산했으면 청산 불가
      //    → 이 청산 주문 자체는 다른 청산 체결 시 이미 취소됨
      // 2. 다른 AFTER 주문에서 이 청산 대기 주문을 취소했을 수도 있으므로
      //    이 청산 대기 주문의 유효성 검증 필요
      const auto& target_entry_order =
          FindFilledEntryOrder(order->GetEntryName(), symbol_idx);
      if (target_entry_order &&
          ExistsPendingOrder(order, OrderSignal::EXIT, symbol_idx)) {
        FillPendingExitOrder(order, *target_entry_order, symbol_idx,
                             fill_price);
      }

      return;
    }

    case OrderSignal::ENTRY: {
      // ※ 진입의 order는 진입 대기 주문 그자체

      // 1. 다른 AFTER 주문에서 해당 진입 대기 주문을 취소했을 수도 있으므로
      //    이 진입 대기 주문의 유효성 검증 필요
      if (ExistsPendingOrder(order, OrderSignal::ENTRY, symbol_idx)) {
        switch (order->GetEntryOrderType()) {
          case MARKET:
            [[fallthrough]];
          case MIT:
            [[fallthrough]];
          case TRAILING: {
            FillPendingMarketEntry(order, symbol_idx, fill_price, price_type);

            return;
          }

          case LIMIT:
            [[fallthrough]];
          case LIT: {
            FillPendingLimitEntry(order, symbol_idx, fill_price, price_type);

            return;
          }

          default: {
            logger_->Log(ERROR_L,
                         "체결을 수행하는 중 엔진 오류가 발생했습니다.",
                         __FILE__, __LINE__, true);

            throw runtime_error(
                "주문 유형은 ORDER_NONE으로 지정할 수 없습니다.");
          }
        }
      }
    }
  }
}

void OrderHandler::ExecuteFunding(const double funding_rate,
                                  const string& funding_time,
                                  const double funding_price,
                                  const int symbol_idx) {
  // 주문마다 펀딩비 정산
  // ※ 체결된 주문이 없으면 펀딩비는 없음
  // ※ 펀딩비 부족 시 강제 청산될 수 있고, 강제 청산된 주문은 진입 체결 주문에서
  //    삭제되므로 역순으로 조회
  const auto& symbol_info = symbol_info_[symbol_idx];
  const auto price_precision = symbol_info.GetPricePrecision();
  const auto qty_precision = symbol_info.GetQtyPrecision();

  // 마지막 자금 로그 이후 펀딩비 정산으로 자금이 바뀌었는지 여부.
  // 같은 펀딩 시각에 포지션이 없는 심볼까지 매번 자금 로그를 남기면
  // 같은 자금 로그가 연달아 반복되므로 실제 정산이 있을 때만 기록
  bool balance_changed = false;

  // 포지션 전체 수량
  const auto& filled_entries = filled_entries_[symbol_idx];
  double position_size = 0.0;
  for (const auto& filled_entry : filled_entries) {
    position_size +=
        filled_entry->GetEntryFilledSize() - filled_entry->GetExitFilledSize();
  }

  for (int order_idx = static_cast<int>(filled_entries.size() - 1);
       order_idx >= 0; order_idx--) {
    auto& filled_entry = filled_entries[order_idx];
    const auto& entry_name = filled_entry->GetEntryName();

    // 펀딩비: 펀딩 비율 * 펀딩 가격(마크 가격) * 진입 포지션 잔량
    const auto entry_direction = filled_entry->GetEntryDirection();
    const auto left_position_size =
        filled_entry->GetEntryFilledSize() - filled_entry->GetExitFilledSize();
    double funding_amount =
        fabs(funding_rate * funding_price * left_position_size);

    // 포지션 방향에 따라 지불인지 수령인지 결정
    // 펀딩 비율 양수: 롱은 지불, 숏은 수령
    // 펀딩 비율 음수: 롱은 수령, 숏은 지불
    if ((IsGreater(funding_rate, 0.0) && entry_direction == LONG) ||
        (IsLess(funding_rate, 0.0) && entry_direction == SHORT)) {
      funding_amount = -funding_amount;  // 지불
    }

    const auto old_left_margin = filled_entry->GetLeftMargin();

    // 격리 마진에서 펀딩비는 포지션 마진(left_margin)에서 직접 증감
    // 지불할 펀딩비가 잔여 마진보다 크다면, 자신의 잔여 마진까지만 지불
    // (부족분은 보험 기금이 충당)
    double actual_funding_amount = funding_amount;
    if (IsLess(actual_funding_amount, 0.0) &&
        IsGreater(fabs(actual_funding_amount), old_left_margin)) {
      actual_funding_amount = -old_left_margin;
    }

    const double abs_actual_funding = fabs(actual_funding_amount);
    const auto adjusted_margin = old_left_margin + actual_funding_amount;

    // 펀딩비 수령 또는 지불 정산
    if (IsGreater(abs_actual_funding, 0.0)) {
      // 강제 청산 가격 재계산
      // 할당 마진과 펀딩비 모두 진입 잔량에 비례하므로
      // 수량 비율로 포지션 전체의 정산 후 마진 계산 가능
      const auto old_liquidation_price = filled_entry->GetLiquidationPrice();
      const auto adjusted_liquidation_price = CalculateLiquidationPrice(
          entry_direction, filled_entry->GetEntryFilledPrice(), position_size,
          adjusted_margin * (position_size / left_position_size), symbol_idx);

      // 펀딩비 수령
      if (IsGreater(actual_funding_amount, 0.0)) {
        // 격리 마진에서 펀딩비 증감은 포지션 마진에만 영향을 주므로
        // 전체 가용 자금을 유지하기 위해 WalletBalance와 UsedMargin 모두
        // 증가시킴
        engine_->IncreaseWalletBalance(abs_actual_funding);
        engine_->IncreaseUsedMargin(abs_actual_funding);

        const auto received_funding_amount =
            filled_entry->GetReceivedFundingAmount() + abs_actual_funding;

        // 진입 주문에 펀딩비 정산
        filled_entry->SetLeftMargin(adjusted_margin)
            .SetLiquidationPrice(adjusted_liquidation_price)
            .AddReceivedFundingCount()
            .SetReceivedFundingAmount(received_funding_amount);

        // 해당 진입 주문을 목표로 하는 청산 대기 주문에 펀딩비 정산
        for (const auto& pending_exit : pending_exits_[symbol_idx]) {
          if (pending_exit->GetEntryName() == entry_name) {
            pending_exit->SetLeftMargin(adjusted_margin)
                .SetLiquidationPrice(adjusted_liquidation_price)
                .AddReceivedFundingCount()
                .SetReceivedFundingAmount(received_funding_amount);
          }
        }

        LogFormattedInfo(
            INFO_L,
            format(
                "[{}] 펀딩비 [{}] 수령 (펀딩 시각 {} | 펀딩 비율 {} | 펀딩 "
                "가격 {} | 포지션 수량 {} | 할당 마진 {} → {} | 강제 청산 가격 "
                "{} → {})",
                entry_name, FormatDollar(abs_actual_funding, true),
                funding_time, FormatPercentage(funding_rate * 100, false),
                funding_price,  // 펀딩 가격은 소수점 정밀도 상관없이 전부 출력
                ToFixedString(left_position_size, qty_precision),
                FormatDollar(old_left_margin, true),
                FormatDollar(adjusted_margin, true),
                ToFixedString(old_liquidation_price, price_precision),
                ToFixedString(adjusted_liquidation_price, price_precision)),
            __FILE__, __LINE__);
      } else {  // 펀딩비 지불
        // 격리 마진에서 펀딩비 증감은 포지션 마진에만 영향을 주므로
        // 전체 가용 자금을 유지하기 위해 WalletBalance와 UsedMargin 모두
        // 감소시킴
        engine_->DecreaseWalletBalance(abs_actual_funding);
        engine_->DecreaseUsedMargin(abs_actual_funding);

        const auto paid_funding_amount =
            filled_entry->GetPaidFundingAmount() - abs_actual_funding;

        // 진입 주문에 펀딩비 정산
        filled_entry->SetLeftMargin(adjusted_margin)
            .SetLiquidationPrice(adjusted_liquidation_price)
            .AddPaidFundingCount()
            .SetPaidFundingAmount(paid_funding_amount);

        // 해당 진입 주문을 목표로 하는 청산 대기 주문에 펀딩비 정산
        for (const auto& pending_exit : pending_exits_[symbol_idx]) {
          if (pending_exit->GetEntryName() == entry_name) {
            pending_exit->SetLeftMargin(adjusted_margin)
                .SetLiquidationPrice(adjusted_liquidation_price)
                .AddPaidFundingCount()
                .SetPaidFundingAmount(paid_funding_amount);
          }
        }

        LogFormattedInfo(
            INFO_L,
            format(
                "[{}] 펀딩비 [{}] 지불 (펀딩 시각 {} | 펀딩 비율 "
                "{} | 펀딩 가격 {} | 포지션 수량 {} | 할당 마진 {} → {} | "
                "강제 청산 가격 {} → {})",
                entry_name, FormatDollar(abs_actual_funding, true),
                funding_time, FormatPercentage(funding_rate * 100, false),
                funding_price,  // 펀딩 가격은 소수점 정밀도 상관없이 전부 출력
                ToFixedString(left_position_size, qty_precision),
                FormatDollar(old_left_margin, true),
                FormatDollar(adjusted_margin, true),
                ToFixedString(old_liquidation_price, price_precision),
                ToFixedString(adjusted_liquidation_price, price_precision)),
            __FILE__, __LINE__);
      }

      balance_changed = true;
    }

    // 펀딩비 지불로 할당 마진을 모두 소진하면 강제 청산
    // (그 외에는 갱신된 강제 청산 가격으로 마크 가격에서 강제 청산 검사)
    //
    // NOTE: 위의 지불 상한과 이 강제 청산은 의도된 근사
    // 실제 바이낸스는 할당 마진이 음수가 되어도 포지션을 유지하고,
    // 강제 청산 가격 도달 시에만 강제 청산 (바이낸스 상담 답변 기준)
    //
    // 음수 마진을 허용하면 지갑 자금도 음수가 될 수 있어
    // 자금 검사, 청산 정산, MDD, 전략 사이징까지 수정 필요
    // 실험상 최종 자금 차이가 1% 이내이므로 근사 유지
    if (IsLessOrEqual(adjusted_margin, 0.0)) {
      LogFormattedInfo(
          WARN_L,
          format("[{}] 펀딩비 지불로 할당 마진을 모두 소진하여 강제 "
                 "청산됩니다. (할당 마진 {})",
                 entry_name, FormatDollar(adjusted_margin, true)),
          __FILE__, __LINE__);

      // 현재 Open 가격에서 강제 청산
      // (펀딩비는 항상 OHLC 시작 전에 정산되므로 시가에서 강제 청산이 타당)
      // 현재 바의 Open Time이 현재 진행 시각의 Open Time과 같지 않으면
      // 펀딩비는 부과되지 않으므로 이 함수 실행 시점에서는 단순히 Open
      // 가격만 가져와서 사용하면 됨
      FillLiquidation(filled_entry, "강제 청산 (마진 부족)", symbol_idx,
                      (bar_->GetCurrentBarDataType() == TRADING
                           ? bar_->GetBarData(TRADING, "")
                           : bar_->GetBarData(MAGNIFIER, ""))
                          ->GetBar(symbol_idx, bar_->GetCurrentBarIndex())
                          .open);

      // 강제 청산 체결 과정에서 현재 자금 로그를 이미 남김
      balance_changed = false;
    }
  }

  // 펀딩비 정산 후 현재 자금 로그
  if (balance_changed) {
    engine_->LogBalance();
  }
}

void OrderHandler::FillLiquidation(const shared_ptr<Order>& filled_entry,
                                   const string& exit_name,
                                   const int symbol_idx,
                                   const double fill_price) {
  // 현재 바 시각 로딩
  const auto current_open_time = engine_->GetCurrentOpenTime();

  // 강제 청산 주문 생성
  const auto liquidation_exit = make_shared<Order>(*filled_entry);
  const auto exit_size = liquidation_exit->GetEntryFilledSize() -
                         liquidation_exit->GetExitFilledSize();
  liquidation_exit->SetExitName(exit_name)
      .SetExitOrderType(MARKET)
      .SetExitDirection(liquidation_exit->GetEntryDirection() == LONG ? SHORT
                                                                      : LONG)
      .SetExitOrderTime(current_open_time)
      .SetExitOrderPrice(fill_price)
      .SetExitOrderSize(exit_size)
      .SetExitFilledTime(current_open_time)
      .SetExitFilledSize(exit_size);

  // 해당 진입 주문을 진입 체결 주문에서 삭제
  // 강제 청산 주문 생성 전 삭제 시, 진입 주문 객체가 삭제되어 주문 생성 오류가
  // 발생할 수 있으므로 강제 청산 주문 생성 후 삭제
  erase(filled_entries_[symbol_idx], filled_entry);

  // 슬리피지가 포함된 체결가 계산
  const double slippage_filled_price =
      CalculateSlippagePrice(MARKET, liquidation_exit->GetExitDirection(),
                             fill_price, exit_size, symbol_idx);

  // 체결가 및 청산/강제 청산 수수료 설정
  liquidation_exit->SetExitFilledPrice(slippage_filled_price)
      .SetExitFee(CalculateTradingFee(MARKET, slippage_filled_price, exit_size))
      .SetLiquidationFee(slippage_filled_price * exit_size *
                         symbol_info_[symbol_idx].GetLiquidationFeeRate());

  // 강제 청산된 진입 이름을 목표로 하는 청산 대기 주문 취소
  // 여러 주문이 취소될 수도 있으므로 역순으로 순회
  const auto& target_name = liquidation_exit->GetEntryName();
  auto& pending_exits = pending_exits_[symbol_idx];

  for (int order_idx = static_cast<int>(pending_exits.size()) - 1;
       order_idx >= 0; order_idx--) {
    // 참조로 받으므로 객체 삭제 시 로딩 불가하므로 참조 카운트 증가
    if (const auto pending_exit = pending_exits[order_idx];
        target_name == pending_exit->GetEntryName()) {
      // 청산 대기 주문은 예약 증거금이 필요하지 않기 때문에 삭제만 함
      pending_exits.erase(pending_exits.begin() + order_idx);

      LogFormattedInfo(
          INFO_L,
          format("{} [{}] 주문 취소 (원본 진입 강제 청산)",
                 Order::OrderTypeToString(pending_exit->GetExitOrderType()),
                 pending_exit->GetExitName()),
          __FILE__, __LINE__);
    }
  }

  // 자금, 통계 업데이트
  ExecuteExit(liquidation_exit, symbol_idx);
}

bool OrderHandler::FillMarketEntry(const shared_ptr<Order>& market_entry,
                                   const int symbol_idx,
                                   const PriceType price_type) {
  // 필요한 정보 로딩
  const auto entry_direction = market_entry->GetEntryDirection();
  const auto entry_filled_price = market_entry->GetEntryFilledPrice();
  const auto entry_filled_size = market_entry->GetEntryFilledSize();
  const auto& order_type_str =
      Order::OrderTypeToString(market_entry->GetEntryOrderType());
  const string& entry_name = market_entry->GetEntryName();
  const auto entry_fee = market_entry->GetEntryFee();
  warn_msg = format("{} [{}] 체결 실패", order_type_str, entry_name);

  // 해당 주문과 반대 방향의 체결 주문이 있으면 모두 청산
  ExitOppositeFilledEntries(entry_direction, market_entry->GetEntryOrderPrice(),
                            symbol_idx);

  // 해당 진입 이름으로 체결된 주문이 없는지 확인
  // (AFTER 전략의 시장가 진입은 FillPendingMarketEntry를 거치지 않으므로 필요)
  RET_FALSE_IF_INVALID(IsValidEntryName(entry_name, symbol_idx))

  // 레버리지 설정
  // 사용자가 AdjustLeverage를 호출하지 못 하게 한 이유는,
  // 반대 방향 주문을 확실하게 청산하고 목표하는 레버리지로 확실하게 진입할 수
  // 있게 하기 위함과, 목표 레버리지를 진입 시점에 직접 변경하는 것보다 엔진
  // 내부 처리가 편리하기 때문
  RET_FALSE_IF_INVALID(
      BaseOrderHandler::AdjustLeverage(market_entry->GetLeverage(), symbol_idx))
  RET_FALSE_IF_INVALID(IsValidMergedLeverage(market_entry, symbol_idx))

  // 시장가 진입 마진을 계산 후 설정
  const double entry_margin = CalculateMargin(
      entry_filled_price, entry_filled_size, price_type, symbol_idx);

  market_entry->SetEntryMargin(entry_margin).SetLeftMargin(entry_margin);

  // 진입 체결 가능 여부 체크 (사용 가능 자금 >= 시장가 진입 마진 + 진입 수수료)
  RET_FALSE_IF_INVALID(HasEnoughBalance(
      engine_->GetAvailableBalance(), entry_margin + entry_fee, "사용 가능",
      format("{} 진입 마진 및 진입 수수료", order_type_str)))

  // 지갑 자금에서 진입 수수료 차감
  engine_->DecreaseWalletBalance(entry_fee);

  // 수수료 차감 로그
  LogFormattedInfo(INFO_L,
                   format("{} [{}] 진입 수수료 [{}] 차감", order_type_str,
                          entry_name, FormatDollar(entry_fee, true)),
                   __FILE__, __LINE__);
  engine_->LogBalance();

  // 사용한 마진에 시장가 진입 마진 증가
  engine_->IncreaseUsedMargin(entry_margin);

  // 전역 항목들 업데이트
  UpdateLastEntryBarIndex(symbol_idx);
  last_entry_prices_[symbol_idx] = entry_filled_price;
  just_entered_ = true;

  // 시장가 진입
  filled_entries_[symbol_idx].push_back(market_entry);
  MergeFilledEntries(symbol_idx);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format("{} [{}] 체결 (체결가 {} | 체결량 {} | 진입 마진 {})",
             order_type_str, entry_name,
             ToFixedString(entry_filled_price, symbol_info.GetPricePrecision()),
             ToFixedString(entry_filled_size, symbol_info.GetQtyPrecision()),
             FormatDollar(entry_margin, true)),
      __FILE__, __LINE__);
  engine_->LogBalance();

  return true;
}

void OrderHandler::ExitOppositeFilledEntries(
    const Direction target_entry_direction, const double entry_order_price,
    const int symbol_idx) {
  is_reverse_exit_ = true;
  reverse_exit_price_ = entry_order_price;

  // 여러 주문이 청산될 수도 있으므로 역순으로 순회
  const auto& filled_entries = filled_entries_[symbol_idx];
  for (int order_idx = static_cast<int>(filled_entries.size()) - 1;
       order_idx >= 0; order_idx--) {
    const auto& filled_entry = filled_entries[order_idx];

    if (const auto filled_entry_direction = filled_entry->GetEntryDirection();
        target_entry_direction != filled_entry_direction) {
      if (!MarketExit(filled_entry_direction == LONG ? "매수 청산 (리버스)"
                                                     : "매도 청산 (리버스)",
                      filled_entry->GetEntryName(),
                      filled_entry->GetEntryFilledSize() -
                          filled_entry->GetExitFilledSize())) {
        throw runtime_error(
            "리버스 청산을 수행하는 중 엔진 오류가 발생했습니다.");
      }
    }
  }

  is_reverse_exit_ = false;
  reverse_exit_price_ = NAN;
}

optional<string> OrderHandler::IsValidMergedLeverage(
    const shared_ptr<Order>& entry_order, const int symbol_idx) {
  const auto& filled_entries = filled_entries_[symbol_idx];

  // 합칠 진입이 없으면 주문 시의 레버리지 검사로 충분
  if (filled_entries.empty()) {
    return nullopt;
  }

  double position_size = entry_order->GetEntryFilledSize();
  double notional_value = entry_order->GetEntryFilledPrice() * position_size;

  for (const auto& filled_entry : filled_entries) {
    const auto left_size =
        filled_entry->GetEntryFilledSize() - filled_entry->GetExitFilledSize();

    position_size += left_size;
    notional_value += filled_entry->GetEntryFilledPrice() * left_size;
  }

  // 합산 명목 가치가 최상위 레버리지 구간을 넘으면 해당되는 구간이 없으므로
  // 구간을 찾기 전 거부
  if (const auto max_notional_value = symbol_info_[symbol_idx]
                                          .GetLeverageBracket()
                                          .back()
                                          .max_notional_value;
      IsGreaterOrEqual(notional_value, max_notional_value)) {
    return format(
        "합산 명목 가치 [{}] 조건 미만족 (조건: 심볼의 최대 명목 가치 [{}] "
        "미만)",
        FormatDollar(notional_value, true),
        FormatDollar(max_notional_value, true));
  }

  return IsValidLeverage(entry_order->GetLeverage(),
                         notional_value / position_size, position_size,
                         symbol_idx);
}

void OrderHandler::MergeFilledEntries(const int symbol_idx) {
  // 바이낸스 단방향 모드에서 같은 심볼의 포지션은 하나이므로
  // 진입별이 아닌 포지션 전체의 평단가, 수량, 마진으로 강제 청산 가격 계산
  const auto& filled_entries = filled_entries_[symbol_idx];

  if (filled_entries.empty()) {
    return;
  }

  double average_price = 0.0;
  double position_size = 0.0;
  double position_margin = 0.0;

  for (const auto& filled_entry : filled_entries) {
    const auto left_size =
        filled_entry->GetEntryFilledSize() - filled_entry->GetExitFilledSize();

    // 진입이 하나면 체결가가 오차 없이 유지되도록 누적 평균으로 계산
    position_size += left_size;
    average_price += (filled_entry->GetEntryFilledPrice() - average_price) *
                     (left_size / position_size);
    position_margin += filled_entry->GetLeftMargin();
  }

  const auto liquidation_price = CalculateLiquidationPrice(
      filled_entries.front()->GetEntryDirection(), average_price, position_size,
      position_margin, symbol_idx);

  for (const auto& filled_entry : filled_entries) {
    const auto left_size =
        filled_entry->GetEntryFilledSize() - filled_entry->GetExitFilledSize();
    const auto left_margin = position_margin * (left_size / position_size);

    filled_entry->SetEntryFilledPrice(average_price)
        .SetLeftMargin(left_margin)
        .SetLiquidationPrice(liquidation_price);

    // 해당 진입 주문을 목표로 하는 청산 대기 주문에도 반영
    for (const auto& pending_exit : pending_exits_[symbol_idx]) {
      if (pending_exit->GetEntryName() == filled_entry->GetEntryName()) {
        pending_exit->SetEntryFilledPrice(average_price)
            .SetLeftMargin(left_margin)
            .SetLiquidationPrice(liquidation_price);
      }
    }
  }
}

void OrderHandler::ExecuteExit(const shared_ptr<Order>& exit_order,
                               const int symbol_idx) {
  // 심볼 정보 로딩
  const auto& symbol_info = symbol_info_[symbol_idx];
  const auto price_precision = symbol_info.GetPricePrecision();
  const auto qty_precision = symbol_info.GetQtyPrecision();

  // 주문 정보 로딩
  const auto entry_direction = exit_order->GetEntryDirection();
  const auto& entry_name = exit_order->GetEntryName();
  const auto entry_filled_price = exit_order->GetEntryFilledPrice();
  const auto entry_filled_size = exit_order->GetEntryFilledSize();
  const auto exit_filled_price = exit_order->GetExitFilledPrice();
  const auto exit_filled_size = exit_order->GetExitFilledSize();
  const auto left_margin = exit_order->GetLeftMargin();
  const auto liquidation_price = exit_order->GetLiquidationPrice();
  const auto& order_type_str =
      Order::OrderTypeToString(exit_order->GetExitOrderType());
  const auto& exit_name = exit_order->GetExitName();

  // 청산 횟수 추가
  exit_order->AddExitCount();

  // 원본 진입 찾기 (존재하면 분할 청산, 미존재하면 전량 청산)
  if (const auto& result = FindFilledEntryOrder(entry_name, symbol_idx)) {
    const auto& entry_order = result->first;

    // 이번 청산 실행 전 보유 포지션 수량 대비 청산 수량 비율 계산
    // ExecuteExit 함수 호출 전, 진입 주문의 총 청산량에 이번 청산의 청산 수량이
    // 포함되도록 계산을 하기 때문에 때문에 조정이 필요함
    const auto total_exit_filled_size = entry_order->GetExitFilledSize();
    const auto exit_size_ratio =
        exit_filled_size /
        (entry_filled_size - total_exit_filled_size + exit_filled_size);

    // 분할 청산이라면 이번 청산 수량 비율만큼 사용한 마진 감소
    const auto exit_margin = left_margin * exit_size_ratio;

    // 사용한 마진 감소
    engine_->DecreaseUsedMargin(exit_margin);

    // 부분 청산 시 포지션 수량 비율에 따른 펀딩비 조정
    const auto received_funding_amount =
        entry_order->GetReceivedFundingAmount();
    const auto exit_received_funding_amount =
        received_funding_amount * exit_size_ratio;
    exit_order->SetReceivedFundingAmount(exit_received_funding_amount);

    const auto paid_funding_amount = entry_order->GetPaidFundingAmount();
    const auto exit_paid_funding_amount = paid_funding_amount * exit_size_ratio;
    exit_order->SetPaidFundingAmount(exit_paid_funding_amount);

    // 진입 마진이 감소했으므로 원본 진입과 원본 진입을 목표로 하는
    // 청산 대기 주문들의 잔여 마진과 강제 청산 가격 수정
    const auto adjusted_received_funding_amount =
        received_funding_amount - exit_received_funding_amount;
    const auto adjusted_paid_funding_amount =
        paid_funding_amount - exit_paid_funding_amount;

    entry_order->SetLeftMargin(left_margin - exit_margin)
        .SetReceivedFundingAmount(adjusted_received_funding_amount)
        .SetPaidFundingAmount(adjusted_paid_funding_amount)
        .AddExitCount();

    for (const auto& pending_exit : pending_exits_[symbol_idx]) {
      if (pending_exit->GetEntryName() == entry_name) {
        pending_exit->SetReceivedFundingAmount(adjusted_received_funding_amount)
            .SetPaidFundingAmount(adjusted_paid_funding_amount)
            .AddExitCount();
      }
    }

    MergeFilledEntries(symbol_idx);

    LogFormattedInfo(
        INFO_L,
        format(
            "[{}] 부분 청산으로 인해 잔여 마진 [{}] → [{}], 강제 청산 가격 "
            "[{}] → [{}], 펀딩비 수령 [{}] → [{}], 펀딩비 지불 [{}] -> [{}] "
            "조정 (진입 수량 [{}] | 부분 청산 수량 [{}] | 전체 청산 수량 [{}])",
            entry_name, FormatDollar(left_margin, true),
            FormatDollar(entry_order->GetLeftMargin(), true),
            ToFixedString(liquidation_price, price_precision),
            ToFixedString(entry_order->GetLiquidationPrice(), price_precision),
            FormatDollar(received_funding_amount, true),
            FormatDollar(adjusted_received_funding_amount, true),
            FormatDollar(paid_funding_amount, true),
            FormatDollar(adjusted_paid_funding_amount, true),
            ToFixedString(entry_filled_size, qty_precision),
            ToFixedString(exit_filled_size, qty_precision),
            ToFixedString(total_exit_filled_size, qty_precision)),
        __FILE__, __LINE__);

    // 명목 가치가 감소했는데 레버리지 구간에 의한 현재 레버리지 조정을 하지
    // 않는 이유는, 명목 가치가 감소할수록 레버리지 구간에서 최대 레버리지가
    // 증가하기 때문
  } else {
    // 전량 청산이라면 이 함수 실행 전 진입 주문에서 이 주문의 원본 주문이
    // 삭제됨 즉, 진입 주문을 찾지 못하면 전량 청산된 것
    //
    // 전량 청산이라면 잔여 마진만큼 사용한 마진 감소
    engine_->DecreaseUsedMargin(left_margin);

    // 합산 명목 가치가 감소했으므로 남은 진입들의 강제 청산 가격 재계산
    // (강제 청산은 남은 진입들도 함께 청산되므로 제외)
    if (IsEqual(exit_order->GetLiquidationFee(), 0.0)) {
      MergeFilledEntries(symbol_idx);
    }
  }

  // 실현 손익 계산
  const double calculated_pnl = CalculatePnl(
      entry_direction, exit_filled_price, entry_filled_price, exit_filled_size);
  double realized_pnl = calculated_pnl;
  const double abs_realized_pnl = fabs(calculated_pnl);
  bool is_bankruptcy_position = false;

  // 지갑 자금에 실현 손익 계산
  if (IsGreaterOrEqual(calculated_pnl, 0.0)) {
    engine_->IncreaseWalletBalance(calculated_pnl);
  } else {
    // 실현 손실이 청산 시 잔여 마진과 같거나 크다면 파산 포지션으로,
    // 추가 손실은 보험 기금으로 충당됨.
    // 즉, 최대 손실은 잔여 마진
    if (IsGreaterOrEqual(abs_realized_pnl, left_margin)) {
      realized_pnl = -left_margin;
      is_bankruptcy_position = true;
    } else {
      realized_pnl = -abs_realized_pnl;
    }

    engine_->DecreaseWalletBalance(fabs(realized_pnl));
  }

  LogFormattedInfo(
      IsEqual(exit_order->GetLiquidationFee(), 0.0) ? INFO_L : ERROR_L,
      format("{} [{}] 체결 ({} [{}] | 체결가 {} | 체결량 {} | 마진 {} | "
             "손익 {} | 실손익 {})",
             order_type_str, exit_name,
             Order::OrderTypeToString(exit_order->GetEntryOrderType()),
             entry_name, ToFixedString(exit_filled_price, price_precision),
             ToFixedString(exit_filled_size, qty_precision),
             FormatDollar(left_margin, true),
             FormatDollar(calculated_pnl, true),
             FormatDollar(realized_pnl, true)),
      __FILE__, __LINE__);
  engine_->LogBalance();

  // 지갑 자금에서 청산 수수료 차감
  //
  // 반드시 실현 손익을 정산한 뒤에 차감
  // 사용 가능 자금이 없는 상태에서 펀딩비로 할당 마진까지 모두 소진하면
  // 지갑 자금이 $0이므로, 수수료를 먼저 차감하면 수익 중인 포지션인데도
  // 지갑 자금 부족 예외로 백테스팅이 중단됨
  const auto exit_fee = exit_order->GetExitFee();
  engine_->DecreaseWalletBalance(exit_fee);

  // 수수료 차감 로그
  LogFormattedInfo(INFO_L,
                   format("{} [{}] 청산 수수료 [{}] 차감", order_type_str,
                          exit_name, FormatDollar(exit_fee, true)),
                   __FILE__, __LINE__);
  engine_->LogBalance();

  // 강제 청산이고 파산 포지션이 아니라면 강제 청산 수수료 부과.
  // 수수료는 청산 시 잔여 마진에서 실현 손실을 뺀 잔여 마진까지만 부과
  if (const auto liquidation_fee = exit_order->GetLiquidationFee();
      IsGreater(liquidation_fee, 0.0)) {
    // 파산 포지션이거나, 잔여 마진 + 실현 손익이 0 이하인 경우에는
    // 강제 청산 수수료는 보험 기금에서 충당
    // -> PnL이 양수여도 펀딩비 부족으로 강제 청산 당할 수 있음
    if (!is_bankruptcy_position && IsGreater(left_margin + realized_pnl, 0.0)) {
      double real_liquidation_fee;
      const double left_margin_after_exit = left_margin + realized_pnl;

      if (IsGreaterOrEqual(liquidation_fee, left_margin_after_exit)) {
        // 계산된 강제 청산 수수료가 PnL 정산 후 잔여 마진보다 많다면 잔여
        // 마진까지만 부과
        real_liquidation_fee = left_margin_after_exit;
      } else {
        real_liquidation_fee = liquidation_fee;
      }

      exit_order->SetLiquidationFee(real_liquidation_fee);
      engine_->DecreaseWalletBalance(real_liquidation_fee);

      LogFormattedInfo(
          ERROR_L,
          format(
              "[{}] 강제 청산 수수료 [{}] 차감 (계산된 강제 청산 수수료 {} | "
              "청산 후 잔여 마진 {})",
              entry_name, FormatDollar(real_liquidation_fee, true),
              FormatDollar(liquidation_fee, true),
              FormatDollar(left_margin_after_exit, true)),
          __FILE__, __LINE__);
      engine_->LogBalance();
    } else {
      exit_order->SetLiquidationFee(0);
    }
  }

  // 전역 항목들 업데이트
  engine_->UpdateStatistics();
  UpdateLastExitBarIndex(symbol_idx);
  last_exit_prices_[symbol_idx] = exit_filled_price;
  just_exited_ = true;

  // 분석기에 청산된 거래 추가
  AddTrade(exit_order, realized_pnl, symbol_idx);
}

optional<FillInfo> OrderHandler::CheckPendingLimitEntry(
    const shared_ptr<Order>& limit_entry, const double price) {
  // 지정가 조건 만족 시 체결 가능
  if (const auto order_price = limit_entry->GetEntryOrderPrice();
      IsLimitPriceSatisfied(limit_entry->GetEntryDirection(), price,
                            order_price)) {
    // 이미 호가창에 있는 주문이므로 갭이 있어도 체결 가격은 지정가
    return FillInfo{limit_entry, OrderSignal::ENTRY, order_price};
  }

  return nullopt;
}

optional<FillInfo> OrderHandler::CheckPendingMitEntry(
    const shared_ptr<Order>& mit_entry, const double price,
    const PriceType price_type) {
  // 터치 시 시장가 체결 가능
  if (const auto touch_price = mit_entry->GetEntryTouchPrice();
      IsPriceTouched(mit_entry->GetEntryTouchDirection(), price, touch_price)) {
    // 시가에서 진입 조건 달성 시 체결 가격은 시가가 됨 (갭 고려)
    return FillInfo{mit_entry, OrderSignal::ENTRY,
                    price_type == OPEN ? price : touch_price};
  }

  return nullopt;
}

optional<FillInfo> OrderHandler::CheckPendingLitEntry(
    const shared_ptr<Order>& lit_entry, int& order_idx, const int symbol_idx,
    const double price, const PriceType price_type) {
  // Order Time이 설정되지 않았으면 지정가 미주문 -> 터치 확인
  const bool was_ordered = lit_entry->GetEntryOrderTime() != -1;
  if (!was_ordered) {
    if (IsPriceTouched(lit_entry->GetEntryTouchDirection(), price,
                       lit_entry->GetEntryTouchPrice())) {
      // 터치 시 지정가 주문 접수
      if (!OrderPendingLitEntry(lit_entry, order_idx, symbol_idx, price_type)) {
        // 주문 실패 시 함수 내에서 해당 주문 삭제 후, 다음 주문 확인으로 넘어감
        return nullopt;
      }
    }
  }

  // Order Time이 설정됐으면 지정가 주문 완료 -> 체결 확인
  // 터치 후 바로 체결 조건이 만족될 수 있으므로 Order Time을 다시 불러와서 확인
  if (lit_entry->GetEntryOrderTime() != -1) {
    if (const auto order_price = lit_entry->GetEntryOrderPrice();
        IsLimitPriceSatisfied(lit_entry->GetEntryDirection(), price,
                              order_price)) {
      // 시가에서 터치와 동시에 체결되면 체결 가격은 시가가 됨 (갭 고려)
      // 이미 주문된 지정가는 호가창에 있으므로 갭이 있어도 지정가에 체결
      return FillInfo{
          lit_entry, OrderSignal::ENTRY,
          price_type == OPEN && !was_ordered ? price : order_price};
    }
  }

  return nullopt;
}

optional<FillInfo> OrderHandler::CheckPendingTrailingEntry(
    const shared_ptr<Order>& trailing_entry, const double price,
    const PriceType price_type) {
  // Extreme Price가 지정되지 않았으면 추적 미시작 -> 터치 확인
  if (isnan(trailing_entry->GetEntryExtremePrice())) {
    if (IsPriceTouched(trailing_entry->GetEntryTouchDirection(), price,
                       trailing_entry->GetEntryTouchPrice())) {
      trailing_entry->SetEntryExtremePrice(price);
    } else {
      // 추적 미시작인데 터치도 안 됐으면 체결이 안 되므로 얼리 리턴
      return nullopt;
    }
  }

  // Extreme Price가 지정되었으면 추적 시작
  // -> 고저가 업데이트 및 체결 터치 확인
  if (double extreme_price = trailing_entry->GetEntryExtremePrice();
      !isnan(extreme_price)) {
    // 주문 정보 로딩
    const auto entry_direction = trailing_entry->GetEntryDirection();
    const auto trail_point = trailing_entry->GetEntryTrailPoint();

    double trail_price = NAN;
    bool should_entry = false;

    if (entry_direction == LONG) {
      // 진입 방향이 매수인 경우, 최저가를 추적
      if (IsLess(price, extreme_price)) {
        trailing_entry->SetEntryExtremePrice(price);
        extreme_price = price;
      }

      // 진입 방향이 매수인 경우, 최저가로부터 Trail Point 증가 시 체결 가능
      if (trail_price = extreme_price + trail_point;
          IsGreaterOrEqual(price, trail_price)) {
        should_entry = true;
      }
    } else if (entry_direction == SHORT) {
      // 진입 방향이 매도인 경우, 최고가를 추적
      if (IsGreater(price, extreme_price)) {
        trailing_entry->SetEntryExtremePrice(price);
        extreme_price = price;
      }

      // 진입 방향이 매도인 경우, 최고가로부터 Trail Point 감소 시 체결 가능
      if (trail_price = extreme_price - trail_point;
          IsLessOrEqual(price, trail_price)) {
        should_entry = true;
      }
    }

    if (should_entry) {
      // 시가에서 진입 조건 달성 시 체결 가격은 시가가 됨 (갭 고려)
      return FillInfo{trailing_entry, OrderSignal::ENTRY,
                      price_type == OPEN ? price : trail_price};
    }
  }

  return nullopt;
}

void OrderHandler::FillPendingMarketEntry(const shared_ptr<Order>& market_entry,
                                          const int symbol_idx,
                                          const double fill_price,
                                          const PriceType price_type) {
  const auto& entry_name = market_entry->GetEntryName();
  warn_msg = format("{} [{}] 체결 실패",
                    Order::OrderTypeToString(market_entry->GetEntryOrderType()),
                    entry_name);

  // 진입 대기 주문에서 삭제
  erase(pending_entries_[symbol_idx], market_entry);

  // 해당 진입 이름으로 체결된 주문이 없는지 확인
  RET_IF_INVALID(IsValidEntryName(entry_name, symbol_idx))

  // 현재 바 시각 로딩
  const auto current_open_time = engine_->GetCurrentOpenTime();

  // 주문 정보 로딩
  const auto entry_filled_size = market_entry->GetEntryOrderSize();
  const auto entry_direction = market_entry->GetEntryDirection();

  // 주문 업데이트
  market_entry->SetEntryOrderTime(current_open_time)
      .SetEntryOrderPrice(fill_price)
      .SetEntryFilledTime(current_open_time)
      .SetEntryFilledSize(entry_filled_size);

  // 슬리피지가 포함된 체결가
  const double slippage_filled_price = CalculateSlippagePrice(
      MARKET, entry_direction, fill_price, entry_filled_size, symbol_idx);
  market_entry->SetEntryFilledPrice(slippage_filled_price);

  // 수수료
  market_entry->SetEntryFee(
      CalculateTradingFee(MARKET, slippage_filled_price, entry_filled_size));

  // 자금 관련 처리 후 체결 주문에 추가
  FillMarketEntry(market_entry, symbol_idx, price_type);
}

void OrderHandler::FillPendingLimitEntry(const shared_ptr<Order>& limit_entry,
                                         const int symbol_idx,
                                         const double fill_price,
                                         const PriceType price_type) {
  const auto& entry_name = limit_entry->GetEntryName();
  const auto order_type_str =
      Order::OrderTypeToString(limit_entry->GetEntryOrderType());
  warn_msg = format("{} [{}] 체결 실패", order_type_str, entry_name);

  // 진입 대기 주문에서 삭제
  erase(pending_entries_[symbol_idx], limit_entry);

  // 해당 진입 이름으로 체결된 주문이 없는지 확인
  if (const auto& warn = IsValidEntryName(entry_name, symbol_idx)) {
    // 중복된 진입 이름이 존재하면 체결 실패
    // 사용한 마진(예약 증거금) 감소
    LogFormattedInfo(WARN_L, *warn, __FILE__, __LINE__);
    engine_->DecreaseUsedMargin(limit_entry->GetEntryMargin());

    WARN_AND_RET()
  }

  // 주문 정보 로딩
  const auto entry_filled_size = limit_entry->GetEntryOrderSize();
  const auto entry_direction = limit_entry->GetEntryDirection();

  // 주문 업데이트
  limit_entry->SetEntryFilledTime(engine_->GetCurrentOpenTime())
      .SetEntryFilledSize(entry_filled_size);

  // 슬리피지가 포함된 체결가
  const double slippage_filled_price = CalculateSlippagePrice(
      LIMIT, entry_direction, fill_price, entry_filled_size, symbol_idx);
  limit_entry->SetEntryFilledPrice(slippage_filled_price);

  // 수수료
  const double entry_fee =
      CalculateTradingFee(LIMIT, slippage_filled_price, entry_filled_size);
  limit_entry->SetEntryFee(entry_fee);

  // ===========================================================================
  // 해당 주문과 반대 방향의 체결 주문이 있으면 모두 청산
  ExitOppositeFilledEntries(entry_direction, limit_entry->GetEntryOrderPrice(),
                            symbol_idx);

  // 레버리지 설정
  // 사용자가 AdjustLeverage를 호출하지 못 하게 한 이유는,
  // 반대 방향 주문을 확실하게 청산하고 목표하는 레버리지로 확실하게 진입할 수
  // 있게 하기 위함과, 목표 레버리지를 진입 시점에 직접 변경하는 것보다 엔진
  // 내부 처리가 편리하기 때문
  if (const auto& warn = BaseOrderHandler::AdjustLeverage(
          limit_entry->GetLeverage(), symbol_idx)) {
    // 레버리지 변경이 실패하면 체결 실패
    // 사용한 마진(예약 증거금) 감소
    LogFormattedInfo(WARN_L, *warn, __FILE__, __LINE__);
    engine_->DecreaseUsedMargin(limit_entry->GetEntryMargin());

    WARN_AND_RET()
  }

  if (const auto& warn = IsValidMergedLeverage(limit_entry, symbol_idx)) {
    // 합친 포지션의 레버리지가 유효하지 않으면 체결 실패
    // 사용한 마진(예약 증거금) 감소
    LogFormattedInfo(WARN_L, *warn, __FILE__, __LINE__);
    engine_->DecreaseUsedMargin(limit_entry->GetEntryMargin());

    WARN_AND_RET()
  }

  // 현재 미실현 손실을 반영한 지정가 진입 마진 재계산
  const auto entry_margin = CalculateMargin(
      slippage_filled_price, entry_filled_size, price_type, symbol_idx);

  // 지정가 예약 마진을 감소 후 재설정
  engine_->DecreaseUsedMargin(limit_entry->GetEntryMargin());
  limit_entry->SetEntryMargin(entry_margin).SetLeftMargin(entry_margin);

  // 진입 가능 여부 체크 (사용 가능 자금 >= 지정가 진입 마진 + 진입 수수료)
  RET_IF_INVALID(HasEnoughBalance(
      engine_->GetAvailableBalance(), entry_margin + entry_fee, "사용 가능",
      format("{} 진입 마진 및 수수료", order_type_str)))

  // 지갑 자금에서 진입 수수료 차감
  engine_->DecreaseWalletBalance(entry_fee);

  // 수수료 차감 로그
  LogFormattedInfo(INFO_L,
                   format("{} [{}] 진입 수수료 [{}] 차감", order_type_str,
                          entry_name, FormatDollar(entry_fee, true)),
                   __FILE__, __LINE__);
  engine_->LogBalance();

  // 사용한 마진에 지정가 진입 마진 증가
  engine_->IncreaseUsedMargin(entry_margin);

  // 전역 항목들 업데이트
  UpdateLastEntryBarIndex(symbol_idx);
  last_entry_prices_[symbol_idx] = slippage_filled_price;
  just_entered_ = true;

  // 지정가 진입
  filled_entries_[symbol_idx].push_back(limit_entry);
  MergeFilledEntries(symbol_idx);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format(
          "{} [{}] 체결 (체결가 {} | 체결량 {} | 진입 마진 {})", order_type_str,
          entry_name,
          ToFixedString(slippage_filled_price, symbol_info.GetPricePrecision()),
          ToFixedString(entry_filled_size, symbol_info.GetQtyPrecision()),
          FormatDollar(entry_margin, true)),
      __FILE__, __LINE__);
  engine_->LogBalance();
}

bool OrderHandler::OrderPendingLitEntry(const shared_ptr<Order>& lit_entry,
                                        int& order_idx, const int symbol_idx,
                                        const PriceType price_type) {
  auto& pending_entries = pending_entries_[symbol_idx];
  const auto order_price = lit_entry->GetEntryOrderPrice();
  const auto order_size = lit_entry->GetEntryOrderSize();

  // 주문 업데이트
  lit_entry->SetEntryOrderTime(engine_->GetCurrentOpenTime());

  // 예약 증거금 계산
  const double entry_margin =
      CalculateMargin(order_price, order_size, price_type, symbol_idx);
  lit_entry->SetEntryMargin(entry_margin).SetLeftMargin(entry_margin);

  // 주문 가능 여부 체크
  if (const auto& warn =
          HasEnoughBalance(engine_->GetAvailableBalance(), entry_margin,
                           "사용 가능", "LIT 주문 마진")) {
    LogFormattedInfo(WARN_L, *warn, __FILE__, __LINE__);

    // 참조로 받으므로 객체 삭제 시 이름 로딩 불가하므로 미리 로딩
    const auto& entry_name = lit_entry->GetEntryName();

    // 주문 실패 시 대기 주문에서 삭제
    pending_entries.erase(pending_entries.begin() + order_idx);

    LogFormattedInfo(
        WARN_L, format("LIT [{}] 주문 취소 (사용 가능 자금 부족)", entry_name),
        __FILE__, __LINE__);

    // CheckPendingEntries에서 주문 순회 시 order_idx를 무조건 증가시키는데,
    // 이 주문이 삭제되면 주문을 하나 건너뛰게 되므로 1을 감소시켜 인덱스를 유지
    order_idx--;

    return false;
  }

  // 사용한 마진에 예약 증거금 증가
  engine_->IncreaseUsedMargin(entry_margin);

  const auto& symbol_info = symbol_info_[symbol_idx];
  LogFormattedInfo(
      INFO_L,
      format("터치로 인해 LIT [{}] 대기 주문 (주문가 {} | 주문량 {})",
             lit_entry->GetEntryName(),
             ToFixedString(order_price, symbol_info.GetPricePrecision()),
             ToFixedString(order_size, symbol_info.GetQtyPrecision())),
      __FILE__, __LINE__);
  engine_->LogBalance();

  return true;
}

optional<FillInfo> OrderHandler::CheckPendingLimitExit(
    const shared_ptr<Order>& limit_exit, const double price) {
  // 지정가 조건 만족 시 체결 가능
  if (const auto order_price = limit_exit->GetExitOrderPrice();
      IsLimitPriceSatisfied(limit_exit->GetExitDirection(), price,
                            order_price)) {
    // 이미 호가창에 있는 주문이므로 갭이 있어도 체결 가격은 지정가
    return FillInfo{limit_exit, OrderSignal::EXIT, order_price};
  }

  return nullopt;
}

optional<FillInfo> OrderHandler::CheckPendingMitExit(
    const shared_ptr<Order>& mit_exit, const double price,
    const PriceType price_type) {
  // 터치 시 시장가 체결 가능
  if (const auto touch_price = mit_exit->GetExitTouchPrice();
      IsPriceTouched(mit_exit->GetExitTouchDirection(), price, touch_price)) {
    // 시가에서 청산 조건 달성 시 체결 가격은 시가가 됨 (갭 고려)
    return FillInfo{mit_exit, OrderSignal::EXIT,
                    price_type == OPEN ? price : touch_price};
  }

  return nullopt;
}

optional<FillInfo> OrderHandler::CheckPendingLitExit(
    const shared_ptr<Order>& lit_exit, const int symbol_idx, const double price,
    const PriceType price_type) {
  // Order Time이 설정되지 않았으면 지정가 미주문 -> 터치 확인
  const bool was_ordered = lit_exit->GetExitOrderTime() != -1;
  if (!was_ordered) {
    if (IsPriceTouched(lit_exit->GetExitTouchDirection(), price,
                       lit_exit->GetExitTouchPrice())) {
      // 주문 업데이트:
      // 청산은 마진이 잡히지 않기 때문에 따로 주문이 필요없으므로 시각만 설정
      lit_exit->SetExitOrderTime(engine_->GetCurrentOpenTime());

      const auto& symbol_info = symbol_info_[symbol_idx];
      LogFormattedInfo(INFO_L,
                       format("LIT [{}] 주문 (주문가 {} | 주문량 {})",
                              lit_exit->GetEntryName(),
                              ToFixedString(lit_exit->GetEntryOrderPrice(),
                                            symbol_info.GetPricePrecision()),
                              ToFixedString(lit_exit->GetEntryOrderSize(),
                                            symbol_info.GetQtyPrecision())),
                       __FILE__, __LINE__);
    }
  }

  // Order Time이 설정됐으면 지정가 주문 완료 -> 체결 확인
  // 터치 후 바로 체결 조건이 만족될 수 있으므로 Order Time을 다시 불러와서 확인
  if (lit_exit->GetExitOrderTime() != -1) {
    if (const auto order_price = lit_exit->GetExitOrderPrice();
        IsLimitPriceSatisfied(lit_exit->GetExitDirection(), price,
                              order_price)) {
      // 시가에서 터치와 동시에 체결되면 체결 가격은 시가가 됨 (갭 고려)
      // 이미 주문된 지정가는 호가창에 있으므로 갭이 있어도 지정가에 체결
      return FillInfo{
          lit_exit, OrderSignal::EXIT,
          price_type == OPEN && !was_ordered ? price : order_price};
    }
  }

  return nullopt;
}

optional<FillInfo> OrderHandler::CheckPendingTrailingExit(
    const shared_ptr<Order>& trailing_exit, const double price,
    const PriceType price_type) {
  // Extreme Price가 지정되지 않았으면 추적 미시작 -> 터치 확인
  if (isnan(trailing_exit->GetExitExtremePrice())) {
    if (IsPriceTouched(trailing_exit->GetExitTouchDirection(), price,
                       trailing_exit->GetExitTouchPrice())) {
      trailing_exit->SetExitExtremePrice(price);
    } else {
      // 추적 미시작인데 터치도 안 됐으면 체결이 안되므로 얼리 리턴
      return nullopt;
    }
  }

  // Extreme Price가 지정되었으면 추적 시작
  // -> 고저가 업데이트 및 체결 터치 확인
  if (double extreme_price = trailing_exit->GetExitExtremePrice();
      !isnan(extreme_price)) {
    // 주문 정보 로딩
    const auto exit_direction = trailing_exit->GetExitDirection();
    const auto trail_point = trailing_exit->GetExitTrailPoint();

    double trail_price = NAN;
    bool should_exit = false;

    if (exit_direction == LONG) {
      // 청산 방향이 매수인 경우, 최저가를 추적
      if (IsLess(price, extreme_price)) {
        trailing_exit->SetExitExtremePrice(price);
        extreme_price = price;
      }

      // 청산 방향이 매수인 경우, 최저가로부터 Trail Point 증가 시 청산
      if (trail_price = extreme_price + trail_point;
          IsGreaterOrEqual(price, trail_price)) {
        should_exit = true;
      }
    } else if (exit_direction == SHORT) {
      // 청산 방향이 매도인 경우, 최고가를 추적
      if (IsGreater(price, extreme_price)) {
        trailing_exit->SetExitExtremePrice(price);
        extreme_price = price;
      }

      // 청산 방향이 매도인 경우, 최고가로부터 Trail Point 감소 시 청산
      if (trail_price = extreme_price - trail_point;
          IsLessOrEqual(price, trail_price)) {
        should_exit = true;
      }
    }

    if (should_exit) {
      // 시가에서 청산 조건 달성 시 체결 가격은 시가가 됨 (갭 고려)
      return FillInfo{trailing_exit, OrderSignal::EXIT,
                      price_type == OPEN ? price : trail_price};
    }
  }

  return nullopt;
}

void OrderHandler::FillPendingExitOrder(
    const shared_ptr<Order>& exit_order,
    const pair<shared_ptr<Order>, int>& target_entry_order,
    const int symbol_idx, const double fill_price) {
  // 현재 바 시각 로딩
  const auto current_open_time = engine_->GetCurrentOpenTime();

  // 참조 삭제 방지를 위해 명시적 복사
  const auto exit = shared_ptr(exit_order);

  // 청산 대기 주문에서 삭제
  auto& pending_exits = pending_exits_[symbol_idx];
  erase(pending_exits, exit_order);

  // 주문 정보 로딩
  const auto& target_name = exit->GetEntryName();
  const auto order_type = exit->GetExitOrderType();
  const auto exit_direction = exit->GetExitDirection();

  // 원본 진입 주문 로딩
  const shared_ptr<Order>& entry_order = target_entry_order.first;
  const int entry_order_idx = target_entry_order.second;

  // 총 청산 체결 수량이 진입 체결 수량보다 크지 않게 조정
  const double exit_filled_size =
      GetAdjustedExitSize(exit->GetExitOrderSize(), entry_order, symbol_idx);

  // 주문 업데이트
  if (order_type == MIT || order_type == TRAILING) {
    exit->SetExitOrderTime(current_open_time).SetExitOrderPrice(fill_price);
  }

  exit->SetExitFilledTime(current_open_time)
      .SetExitFilledSize(exit_filled_size);

  // 슬리피지가 포함된 체결가
  const double slippage_filled_price = CalculateSlippagePrice(
      order_type, exit_direction, fill_price, exit_filled_size, symbol_idx);
  exit->SetExitFilledPrice(slippage_filled_price);

  // 수수료
  exit->SetExitFee(
      CalculateTradingFee(order_type, slippage_filled_price, exit_filled_size));

  // 원본 진입 주문에 청산 체결 수량 추가
  const double total_exit_filled_size =
      entry_order->GetExitFilledSize() + exit_filled_size;
  entry_order->SetExitFilledSize(total_exit_filled_size);

  // 원본 진입 주문의 청산 체결 수량이 진입 체결 수량과 같으면
  // filled_entries에서 원본 진입 주문 삭제
  if (IsEqual(total_exit_filled_size, entry_order->GetEntryFilledSize())) {
    auto& filled_entries = filled_entries_[symbol_idx];
    filled_entries.erase(filled_entries.begin() + entry_order_idx);

    // 같은 진입 이름을 목표로 하는 청산 대기 주문 취소
    for (int order_idx = static_cast<int>(pending_exits.size()) - 1;
         order_idx >= 0; order_idx--) {
      if (const auto pending_exit = pending_exits[order_idx];
          target_name == pending_exit->GetEntryName()) {
        // 청산 대기 주문은 예약 증거금이 필요하지 않기 때문에 삭제만 함
        pending_exits.erase(pending_exits.begin() + order_idx);

        LogFormattedInfo(
            INFO_L,
            format("{} [{}] 주문 취소 (원본 진입 전량 청산)",
                   Order::OrderTypeToString(pending_exit->GetExitOrderType()),
                   pending_exit->GetExitName()),
            __FILE__, __LINE__);
      }
    }
  }

  // 자금, 통계 업데이트
  ExecuteExit(exit, symbol_idx);
}

optional<pair<shared_ptr<Order>, int>> OrderHandler::FindFilledEntryOrder(
    const string& entry_name, const int symbol_idx) const {
  const auto& filled_entries = filled_entries_[symbol_idx];

  // 현재 심볼의 체결된 진입들 순회
  for (int order_idx = 0; order_idx < filled_entries.size(); order_idx++) {
    // entry_name과 같은 이름의 진입이 있으면 반환
    // 동일한 이름으로 진입 체결이 불가하니 찾으면 바로 반환하면 됨
    if (const auto& filled_entry = filled_entries[order_idx];
        filled_entry->GetEntryName() == entry_name) {
      return make_pair(filled_entry, order_idx);
    }
  }

  // 원본 진입 주문을 찾지 못하면 nullopt 반환
  return nullopt;
}

bool OrderHandler::ExistsPendingOrder(const shared_ptr<Order>& pending_order,
                                      const OrderSignal order_signal,
                                      const int symbol_idx) const {
  const auto& target_pending_orders = [&]() -> const auto& {
    if (order_signal == OrderSignal::ENTRY) {
      return pending_entries_[symbol_idx];
    }

    if (order_signal == OrderSignal::EXIT) {
      return pending_exits_[symbol_idx];
    }

    logger_->Log(ERROR_L,
                 "대기 주문의 유효성 확인 중 엔진 오류가 발생했습니다.",
                 __FILE__, __LINE__, true);

    throw runtime_error(
        "주문 시그널 LIQUIDATION은 대기 주문으로 존재할 수 없습니다.");
  }();

  return ranges::find(target_pending_orders, pending_order) !=
         target_pending_orders.end();
}

double OrderHandler::GetAdjustedExitSize(const double exit_size,
                                         const shared_ptr<Order>& entry_order,
                                         const int symbol_idx) {
  const auto entry_filled_size = entry_order->GetEntryFilledSize();
  const auto exit_filled_size = entry_order->GetExitFilledSize();

  // 청산 수량 + 분할 청산한 수량이 진입 수량 이상이라면
  if (const auto total_exit_size = exit_size + exit_filled_size;
      IsGreaterOrEqual(total_exit_size, entry_filled_size)) {
    // 청산 가능한 최대값으로 조정하여 반환
    // (분할 청산 후의 잔량은 부동 소수점 오차로 수량 단위와 어긋날 수 있으므로
    // 반올림)
    return RoundToStep(entry_filled_size - exit_filled_size,
                       symbol_info_[symbol_idx].GetQtyStep());
  }

  return exit_size;
}

void OrderHandler::AddTrade(const shared_ptr<Order>& exit_order,
                            const double realized_pnl,
                            const int symbol_idx) const {
  // 중복 사용 변수 로딩
  const auto qty_step = symbol_info_[symbol_idx].GetQtyStep();
  const int64_t entry_time = exit_order->GetEntryFilledTime();
  const int64_t exit_time = exit_order->GetExitFilledTime();
  const auto entry_filled_size = exit_order->GetEntryFilledSize();
  const auto exit_filled_size = exit_order->GetExitFilledSize();

  // 진입 수량 대비 청산 수량만큼 진입 수수료를 배분
  // 배분하는 이유는, 첫 분할 청산에서 모든 진입 수수료를 감당하면
  // 손익률이 왜곡되기 때문
  const auto entry_fee =
      exit_filled_size / entry_filled_size * exit_order->GetEntryFee();
  const auto exit_fee = exit_order->GetExitFee();
  const auto liquidation_fee = exit_order->GetLiquidationFee();
  const auto received_funding_amount = exit_order->GetReceivedFundingAmount();
  const auto received_funding_count = exit_order->GetReceivedFundingCount();
  const auto paid_funding_amount = exit_order->GetPaidFundingAmount();
  const auto paid_funding_count = exit_order->GetPaidFundingCount();
  const auto total_funding_amount =
      received_funding_amount + paid_funding_amount;
  const double realized_net_pnl =  // 펀딩비를 정산하고 진입, 청산, 강제 청산
                                   // 수수료를 제외한 순손익
      realized_pnl + total_funding_amount - entry_fee - exit_fee -
      liquidation_fee;

  const auto current_wallet_balance = engine_->GetWalletBalance();
  const auto cum_pnl = current_wallet_balance - initial_balance_;

  // 동시 보유 심볼 개수 카운트
  int symbol_count = 0;

  // 모든 심볼의 체결된 진입 순회
  for (const auto& filled_entry : filled_entries_) {
    // 해당 심볼 덱에 체결된 진입이 있다면 심볼 개수 추가
    if (!filled_entry.empty()) {
      symbol_count++;
    }
  }

  // 거래 내역에 거래 추가
  analyzer_->AddTrade(
      Trade()
          .SetSymbolName(symbol_names_[symbol_idx])
          .SetEntryName(exit_order->GetEntryName())
          .SetExitName(exit_order->GetExitName())
          .SetEntryDirection(exit_order->GetEntryDirection() == LONG ? "매수"
                                                                     : "매도")
          .SetEntryTime(UtcTimestampToUtcDatetime(entry_time))
          .SetExitTime(UtcTimestampToUtcDatetime(exit_time))
          // 단순한 차를 쓰는 이유는 체결 시각의 정확성을 보장할 수 없으므로
          // 평균값을 사용하기 때문. 예를 들면, 1시 ~ 4시 주문일 시
          // 평균 1시 30분 진입 ~ 평균 4시 30분 청산 => 3시간 보유
          .SetHoldingTime(FormatTimeDiff(exit_time - entry_time))
          .SetLeverage(exit_order->GetLeverage())
          .SetEntryPrice(exit_order->GetEntryFilledPrice())
          .SetEntrySize(  // 부동 소수점 오류 방지를 위해 반올림
              RoundToStep(exit_order->GetEntryFilledSize(), qty_step))
          .SetExitPrice(exit_order->GetExitFilledPrice())
          .SetExitSize(  // 부동 소수점 오류 방지를 위해 반올림
              RoundToStep(exit_order->GetExitFilledSize(), qty_step))
          .SetLiquidationPrice(exit_order->GetLiquidationPrice())
          .SetReceivedFundingCount(received_funding_count)
          .SetReceivedFundingAmount(received_funding_amount)
          .SetPaidFundingCount(paid_funding_count)
          .SetPaidFundingAmount(paid_funding_amount)
          .SetTotalFundingCount(received_funding_count + paid_funding_count)
          .SetTotalFundingAmount(total_funding_amount)
          .SetEntryFee(entry_fee)
          .SetExitFee(exit_fee)
          .SetLiquidationFee(liquidation_fee)
          .SetPnl(realized_pnl)
          .SetNetPnl(realized_net_pnl)
          .SetIndividualPnlPer(realized_net_pnl / exit_order->GetEntryMargin() *
                               100)
          .SetTotalPnlPer(realized_net_pnl / exit_order->GetWbWhenEntryOrder() *
                          100)
          .SetWalletBalance(current_wallet_balance)
          .SetMaxWalletBalance(engine_->GetMaxWalletBalance())
          .SetDrawdown(engine_->GetDrawdown())
          .SetMaxDrawdown(engine_->GetMaxDrawdown())
          .SetCumPnl(cum_pnl)
          .SetCumPnlPer(cum_pnl / initial_balance_ * 100)
          .SetSymbolCount(symbol_count),
      exit_order->GetExitCount());
}

}  // namespace backtesting::order
