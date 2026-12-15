// 표준 라이브러리
#include <chrono>
#include <format>

// 파일 헤더
#include "Engines/BarData.hpp"

// 내부 헤더
#include "Engines/Exception.hpp"
#include "Engines/Logger.hpp"

// 네임 스페이스
namespace backtesting {
using namespace exception;
using namespace logger;
}  // namespace backtesting

namespace backtesting::bar {

BarData::BarData(const string& bar_data_type) : num_symbols_(0) {
  this->bar_data_type_ = bar_data_type;
}
BarData::~BarData() = default;

void BarData::SetBarData(const string& symbol_name, const string& timeframe,
                         const string& file_path, BarVector&& bars) {
  // 유효성 검사
  IsValidSettings(symbol_name, timeframe);

  // 바 정보 설정
  num_bars_.push_back(bars.size());
  bar_data_.push_back(std::move(bars));
  bar_data_path_.push_back(file_path);
  symbol_names_.push_back(symbol_name);
  num_symbols_++;

  if (timeframe_.empty()) {
    timeframe_ = timeframe;
  }
}

Bar& BarData::SafeGetBar(const int symbol_idx, const size_t bar_idx) {
  IsValidIndex(symbol_idx, bar_idx);

  return bar_data_[symbol_idx][bar_idx];
}

Bar& BarData::GetBar(const int symbol_idx, const size_t bar_idx) {
  return bar_data_[symbol_idx][bar_idx];
}

string BarData::GetBarDataPath(const int symbol_idx) const {
  return bar_data_path_[symbol_idx];
}

string& BarData::GetSafeSymbolName(const int symbol_idx) {
  IsValidSymbolIndex(symbol_idx);

  return symbol_names_[symbol_idx];
}

int BarData::GetNumSymbols() const { return num_symbols_; }

size_t BarData::GetSafeNumBars(const int symbol_idx) const {
  IsValidSymbolIndex(symbol_idx);

  return num_bars_[symbol_idx];
}

size_t BarData::GetNumBars(const int symbol_idx) const {
  return num_bars_[symbol_idx];
}

string& BarData::GetTimeframe() { return timeframe_; }

void BarData::IsValidIndex(const int symbol_idx, const size_t bar_idx) const {
  IsValidSymbolIndex(symbol_idx);
  IsValidBarIndex(symbol_idx, bar_idx);
}

void BarData::IsValidSymbolIndex(const int symbol_idx) const {
  if (symbol_idx > num_symbols_ - 1 || symbol_idx < 0) {
    throw IndexOutOfRange(
        format("지정된 심볼 인덱스 [{}]은(는) 최대값 [{}]을(를)"
               " 초과했거나 0 미만입니다.",
               symbol_idx, num_symbols_ - 1));
  }
}

void BarData::IsValidBarIndex(const int symbol_idx,
                              const size_t bar_idx) const {
  // 0보다 작은 조건은 size_t이므로 제외
  if (bar_idx > num_bars_[symbol_idx] - 1) {
    throw IndexOutOfRange(format(
        "[{}] 지정된 바 인덱스 [{}]은(는) 최대값 [{}]을(를) 초과했습니다.",
        symbol_names_[symbol_idx], bar_idx, num_bars_[symbol_idx] - 1));
  }
}

void BarData::IsValidSettings(const string& symbol_name,
                              const string& timeframe) const {
  if (symbol_name.empty()) {
    throw InvalidValue("심볼 이름이 비어있습니다.");
  }

  for (const auto& symbol : symbol_names_) {
    if (symbol == symbol_name) {
      throw InvalidValue(
          format("[{} {}]은(는) {} 바 데이터에 이미 추가된 심볼입니다.",
                 symbol_name, timeframe, bar_data_type_));
    }
  }

  if (!timeframe_.empty() && timeframe != timeframe_) {
    throw InvalidValue(
        format("주어진 타임프레임 [{}]은(는) {} 바 데이터로 추가된 타임프레임 "
               "[{}]와(과) 일치하지 않습니다.",
               timeframe, bar_data_type_, timeframe_));
  }
}

}  // namespace backtesting::bar
