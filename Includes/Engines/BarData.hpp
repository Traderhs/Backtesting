#pragma once

// 표준 라이브러리
#include <cstdint>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

// 내부 헤더
#include "Engines/Export.hpp"

// 네임 스페이스
using namespace std;

namespace backtesting::bar {

/// 하나의 바 구조를 지정하는 구조체
struct BACKTESTING_API Bar {
  Bar() = default;  // 명시적 초기화용
  Bar(const int64_t open_time, const double open, const double high,
      const double low, const double close, const double volume,
      const int64_t close_time) {
    this->open_time = open_time;
    this->open = open;
    this->high = high;
    this->low = low;
    this->close = close;
    this->volume = volume;
    this->close_time = close_time;
  }

  int64_t open_time;
  double open;
  double high;
  double low;
  double close;
  double volume;
  int64_t close_time;
};

/// 원소를 값 초기화(0 채움)하지 않고 기본 초기화하는 할당자.
/// 바 데이터처럼 생성 직후 모든 원소를 덮어쓰는 큰 배열에서
/// 불필요한 0 채우기를 피하기 위해 사용
template <typename T>
class DefaultInitAllocator : public allocator<T> {
 public:
  using allocator<T>::allocator;

  template <typename U>
  struct rebind {
    using other = DefaultInitAllocator<U>;
  };

  template <typename U>
  void construct(U* ptr) noexcept(is_nothrow_default_constructible_v<U>) {
    ::new (static_cast<void*>(ptr)) U;
  }

  template <typename U, typename... Args>
  void construct(U* ptr, Args&&... args) {
    ::new (static_cast<void*>(ptr)) U(std::forward<Args>(args)...);
  }
};

/// 한 심볼의 시계열 바 배열
using BarVector = vector<Bar, DefaultInitAllocator<Bar>>;

/// 바 데이터를 심볼별 시계열 순서대로 벡터화하여 저장하는 클래스
class BACKTESTING_API BarData final {
 public:
  explicit BarData(const string& bar_data_type);
  ~BarData();

  BarData() = delete;

  /// 한 심볼의 바 배열을 복사 없이 저장하는 함수
  /// @param symbol_name 심볼 이름
  /// @param timeframe 심볼 타임프레임
  /// @param file_path 바 데이터 경로 (Config 저장용)
  /// @param bars 시계열 순서의 바 배열 (이동됨)
  void SetBarData(const string& symbol_name, const string& timeframe,
                  const string& file_path, BarVector&& bars);

  /// 심볼과 바 인덱스의 범위 검사 후 해당되는 바를 반환하는 함수
  [[nodiscard]] Bar& SafeGetBar(int symbol_idx, size_t bar_idx);

  /// 심볼 인덱스와 바 인덱스에 해당되는 바를 반환하는 함수
  [[nodiscard]] Bar& GetBar(int symbol_idx, size_t bar_idx);

  /// 심볼 인덱스에 해당되는 바 데이터 경로를 반환하는 함수
  [[nodiscard]] string GetBarDataPath(int symbol_idx) const;

  /// 심볼 인덱스에 해당하는 심볼의 이름을 반환하는 함수
  [[nodiscard]] string& GetSafeSymbolName(int symbol_idx);

  /// 바 데이터에 추가된 심볼의 개수를 반환하는 함수
  [[nodiscard]] int GetNumSymbols() const;

  /// 해당되는 심볼 인덱스의 범위 검사 후 바 개수를 반환하는 함수
  [[nodiscard]] size_t GetSafeNumBars(int symbol_idx) const;

  /// 해당되는 심볼의 바 개수를 반환하는 함수
  [[nodiscard]] size_t GetNumBars(int symbol_idx) const;

  /// 바 데이터의 타임프레임을 반환하는 함수
  [[nodiscard]] string& GetTimeframe();

  /// 인덱스 유효성을 검증하는 함수
  void IsValidIndex(int symbol_idx, size_t bar_idx) const;

  /// 심볼 인덱스 유효성을 검증하는 함수
  void IsValidSymbolIndex(int symbol_idx) const;

  /// 바 인덱스 유효성을 검증하는 함수
  void IsValidBarIndex(int symbol_idx, size_t bar_idx) const;

 private:
  // 첫 번째 벡터: 심볼 인덱스, 두 번째 벡터: 해당 벡터의 바 인덱스
  vector<BarVector> bar_data_;

  // 설정에서 경로 저장용
  vector<string> bar_data_path_;

  vector<string> symbol_names_;  // 심볼 인덱스에 해당하는 심볼의 이름
  int num_symbols_;              // 심볼의 개수
  vector<size_t> num_bars_;      // 심볼 인덱스에 해당하는 심볼의 바 개수
  string timeframe_;             // 바 데이터의 타임프레임
  string bar_data_type_;         // 바 데이터 타입 문자열

  // 심볼 설정의 유효성 검사
  void IsValidSettings(const string& symbol_name,
                       const string& timeframe) const;
};

}  // namespace backtesting::bar
