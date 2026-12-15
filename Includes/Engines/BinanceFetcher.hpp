#pragma once

// 표준 라이브러리
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <string>

// 내부 헤더
#include "Engines/BaseFetcher.hpp"
#include "Engines/Export.hpp"

// 전방 선언
namespace arrow {
class Array;
}

namespace backtesting::logger {
class Logger;
}

// 네임 스페이스
using namespace std;
using namespace backtesting::logger;

namespace backtesting::fetcher {

/// Binance 바 데이터의 Fetch와 Update를 담당하는 클래스
class BACKTESTING_API BinanceFetcher final : public BaseFetcher {
 public:
  BinanceFetcher() = delete;
  explicit BinanceFetcher(string api_key_env_var, string api_secret_env_var);
  explicit BinanceFetcher(string api_key_env_var, string api_secret_env_var,
                          string market_data_directory);

  /**
   * 지정된 심볼과 시간 프레임에 대한 연속 선물 klines 데이터를
   * Fetch 후 Parquet 형식으로 저장하는 함수
   *
   * @param symbol 연속 선물 캔들스틱 데이터를 가져올
   *               거래 쌍 심볼(예: "BTCUSDT")
   * @param timeframe 연속 선물 캔들스틱 데이터의 타임프레임(예: "1m", "1h")
   * @param continuous_klines_directory
   *        연속 선물 캔들스틱 데이터를 저장할 폴더 경로
   */
  void FetchContinuousKlines(
      const string& symbol, const string& timeframe,
      const string& continuous_klines_directory = "") const;

  /**
   * 지정된 심볼과 시간 프레임에 대한 연속 선물 캔들스틱 데이터를
   * 업데이트하는 함수
   *
   * @param symbol 업데이트 할 연속 선물 캔들스틱 데이터의
   *               거래 쌍 심볼(예: "BTCUSDT")
   * @param timeframe 캔들스틱 데이터의 타임프레임(예: "1m", "1h")
   * @param continuous_klines_directory
   *        연속 선물 캔들스틱 데이터가 저장된 폴더 경로
   */
  void UpdateContinuousKlines(
      const string& symbol, const string& timeframe,
      const string& continuous_klines_directory = "") const;

  /**
   * 지정된 심볼과 시간 프레임에 대한 마크 가격 캔들스틱 데이터를
   * Fetch 후 Parquet 형식으로 저장하는 함수.
   *
   * @param symbol 마크 가격 캔들스틱 데이터를 가져올
   *               거래 쌍 심볼(예: "BTCUSDT")
   * @param timeframe 마크 가격 캔들스틱 데이터의 타임프레임(예: "1m", "1h")
   * @param mark_price_klines_directory
   *        마크 가격 캔들스틱 데이터를 저장할 폴더 경로
   */
  void FetchMarkPriceKlines(
      const string& symbol, const string& timeframe,
      const string& mark_price_klines_directory = "") const;

  /**
   * 지정된 심볼과 시간 프레임에 대한 마크 가격 캔들스틱 데이터를
   * 업데이트하는 함수
   *
   * @param symbol 업데이트 할 마크 가격 캔들스틱 데이터의
   *               거래 쌍 심볼(예: "BTCUSDT")
   * @param timeframe 마크 가격 캔들스틱 데이터의 타임프레임(예: "1m", "1h")
   * @param mark_price_klines_directory
   *        마크 가격 캔들스틱 데이터가 저장된 폴더 경로
   */
  void UpdateMarkPriceKlines(
      const string& symbol, const string& timeframe,
      const string& mark_price_klines_directory = "") const;

  /**
   * 지정된 심볼에 대한 펀딩 비율 데이터를 Fetch 후 json 형식으로 저장하는 함수
   *
   * @param symbol 펀딩 비율 데이터를 가져올
   *               거래 쌍 심볼(예: "BTCUSDT")
   * @param funding_rates_directory 펀딩 비율 데이터를 저장할 폴더 경로
   */
  void FetchFundingRates(const string& symbol,
                         const string& funding_rates_directory = "") const;

  /**
   * 지정된 심볼에 대한 펀딩 비율 데이터를 업데이트하는 함수
   *
   * @param symbol 업데이트 할 펀딩 비율 데이터의
   *               거래 쌍 심볼(예: "BTCUSDT")
   * @param funding_rates_directory 펀딩 비율 데이터가 저장된 폴더 경로
   */
  void UpdateFundingRates(const string& symbol,
                          const string& funding_rates_directory = "") const;

  /// 바이낸스 선물 거래소 정보를 Fetch하고 json 형식으로 저장하는 함수
  static void FetchExchangeInfo(const string& exchange_info_path);

  /// 바이낸스 레버리지 구간을 Fecth하고 json 형식으로 저장하는 함수
  void FetchLeverageBracket(const string& leverage_bracket_path) const;

 private:
  static shared_ptr<Logger>& logger_;  // 로그용 객체

  static string header_;            // 바이낸스 API 헤더 문자열
  static string futures_endpoint_;  // 선물 엔드 포인트

  static string server_time_url_;        // 서버 시각 URL
  static string continuous_klines_url_;  // 연속 선물 Klines URL
  static string mark_price_klines_url_;  // 마크 가격 Klines URL
  static string funding_rates_url_;      // 펀딩 비율 URL
  static string exchange_info_url_;      // 거래소 정보 URL
  static string leverage_bracket_url_;   // 레버리지 구간 URL

  string api_key_env_var_;     // API 키를 저장한 환경 변수 이름
  string api_secret_env_var_;  // API 시크릿을 저장한 환경 변수 이름

  string market_data_directory_;        // Data 폴더 경로
  string continuous_klines_directory_;  // 연속 선물 Klines 폴더 경로
  string mark_price_klines_directory_;  // 마크 Klines 폴더 경로
  string funding_rates_directory_;      // Funding Rate 폴더 경로

  // 바이낸스 REQUEST_WEIGHT 제한을 위한 토큰 버킷
  class BACKTESTING_API TokenBucket {
   public:
    TokenBucket() = delete;

    static TokenBucket& GetBinanceLimiter();

    void Acquire(double weight = 1.0);

    /// 현재 사용 가능한 weight를 반환하는 함수
    [[nodiscard]] double GetAvailableTokens();

   private:
    /// @param capacity 최대 누적 weight
    /// @param refill_per_sec 초당 회복량
    TokenBucket(double capacity, double refill_per_sec);

    // 내부적으로 토큰을 보충하는 함수
    void refill();

    static TokenBucket* limiter_;
    double capacity_;     // 최대 누적 weight
    double tokens_;       // 현재 보유 weight
    double refill_rate_;  // 초당 회복 weight

    chrono::time_point<chrono::steady_clock> last_refill_;
    mutex mutex_;
    condition_variable cv_;
  };

  // TokenBucket 요청 헬퍼
  static void AcquireBinanceWeight(double weight);

  /**
   * Binance API를 사용하여 지정된 URL과 파라미터에 대한
   * 캔들스틱 데이터를 연속적으로 Fetch하는 함수
   *
   * @param url 데이터를 가져올 API의 URL
   * @param params 요청에 사용될 파라미터
   * @param forward 데이터를 가져오는 방향. true이면 데이터를 앞으로
   *                가져오고, false이면 데이터를 뒤로 가져옴
   * @return 가져온 데이터를 나타내는 deque의 비동기 future 객체
   */
  static future<vector<json>> FetchKlines(
      const string& url, const unordered_map<string, string>& params,
      bool forward);

  /**
   * 업데이트로 받을 바 개수에 맞는 요청 개수(limit)를 반환하는 함수.
   *
   * 바이낸스 Klines 요청 Weight는 limit에 따라 정해지므로
   * ([1, 100): 1, [100, 500): 2, [500, 1000]: 5),
   * 새로 받을 바(진행 중인 바 포함)가 적은 일반적인 업데이트는
   * 99개(Weight 1)로 요청하여 Weight 절약
   *
   * 예상보다 바가 많으면 페이지를 이어서 요청하므로 결과는 동일
   *
   * @param last_open_time 저장된 마지막 바의 Open Time
   * @param timeframe 바 데이터의 타임프레임
   * @return 요청 개수 문자열
   */
  [[nodiscard]] static string GetUpdateKlinesLimit(int64_t last_open_time,
                                                   const string& timeframe);

  /**
   * Binance API를 사용하여 지정된 URL과 파라미터에 대한
   * 펀딩 비율 데이터를 연속적으로 Fetch하는 함수
   *
   * @param url 데이터를 가져올 API의 URL
   * @param params 요청에 사용될 파라미터
   * @return 가져온 데이터를 나타내는 deque의 비동기 future 객체
   */
  static future<vector<json>> FetchContinuousFundingRates(
      const string& url, const unordered_map<string, string>& params);

  /**
   * 주어진 기간 문자열을 파일 이름에 적합한 형식으로 변환
   *
   * @param timeframe 원래의 타임프레임 문자열
   * @return 파일 이름용으로 형식화된 타임프레임을 나타내는 문자열
   */
  static string GetFilenameWithTimeframe(const string& timeframe);

  /**
   * 주어진 JSON 형식의 kline 데이터를 빌더로 구성된 벡터에 추가한 뒤
   * Arrow Array로 변환하여 반환
   *
   * @param klines 추가할 klines 데이터를 포함하는 JSON 객체의 deque
   * @return 변환된 Arrow Array Vector
   */
  static vector<shared_ptr<arrow::Array>> GetArraysAddedKlines(
      const vector<json>& klines);

  /**
   * 주어진 klines 데이터를 변환하여 더 쉽게 다룰 수 있는 형식으로 변환하는
   * 함수.
   *
   * 현물 데이터와 선물 데이터의 데이터 조정 시 double 형식의 가격
   * 데이터가 필요하므로 가격 데이터는 double로 변환.
   *
   * @param klines 변환할 klines 데이터를 포함하는 deque
   * @param drop_latest 변환 과정에서 최신 데이터를 포함하지 않을지를
   *                    결정하는 플래그. true일 경우 진행 중인 바와
   *                    마감 후 15초가 지나지 않은 바
   *                    (아직 값이 바뀔 수 있는 바)를 제거
   * @return 변환된 klines 데이터를 포함하는 deque
   */
  static vector<json> TransformKlines(const vector<json>& klines,
                                      bool drop_latest);

  /**
   * 주어진 현물 klines와 선물 klines 데이터를 병합하여 조정된 klines 데이터를
   * 반환하는 함수.
   *
   * @param spot_klines 병합할 현물 klines 데이터의 deque
   * @param futures_klines 병합할 선물 klines 데이터의 deque
   * @return 현물 데이터와 선물 데이터가 병합된 새로운 klines deque
   */
  static vector<json> ConcatKlines(const vector<json>& spot_klines,
                                   const vector<json>& futures_klines);

  /**
   * 주어진 klines 데이터를 Parquet 파일로 변환하고 저장하는 함수
   *
   * @param klines 저장할 klines 데이터를 포함하는 JSON 객체의 deque
   * @param directory_path 데이터를 저장할 폴더의 경로
   * @param file_name 파일 이름
   * @param save_split_files 분할 저장을 할지 결정하는 플래그
   * @param reset_directory 저장 폴더를 초기화하고 저장하는지 결정하는 플래그
   */
  static void SaveKlines(const vector<json>& klines,
                         const string& directory_path, const string& file_name,
                         bool save_split_files, bool reset_directory);

  /// 백슬래시를 모두 슬래시로 변환하여 반환하는 함수
  static string ConvertBackslashToSlash(const string& path_string);

  /// 바이낸스 선물 서버 시각을 Fetch하여 반환하는 함수
  static int64_t GetServerTime();
};

}  // namespace backtesting::fetcher
