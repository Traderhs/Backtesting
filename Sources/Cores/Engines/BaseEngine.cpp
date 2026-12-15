// 표준 라이브러리
#include <filesystem>
#include <format>
#include <fstream>
#include <mutex>
#include <system_error>
#include <unordered_map>
#include <utility>

// 외부 라이브러리
#include "nlohmann/json.hpp"

// 파일 헤더
#include "Engines/BaseEngine.hpp"

// 내부 헤더
#include "Engines/Analyzer.hpp"
#include "Engines/BarHandler.hpp"
#include "Engines/Config.hpp"
#include "Engines/DataUtils.hpp"
#include "Engines/Exception.hpp"
#include "Engines/Logger.hpp"
#include "Engines/SymbolInfo.hpp"

// 네임 스페이스
using namespace std;
namespace backtesting {
using namespace exception;
using namespace utils;
}  // namespace backtesting

namespace backtesting::engine {

BaseEngine::BaseEngine()
    : engine_initialized_(false),
      trading_bar_num_symbols_(0),
      trading_bar_time_diff_(0),
      magnifier_bar_time_diff_(0),
      wallet_balance_(NAN),
      used_margin_(0),
      available_balance_(NAN),
      is_bankruptcy_(false),
      max_wallet_balance_(NAN),
      drawdown_(0),
      max_drawdown_(0) {}
BaseEngine::~BaseEngine() = default;

BACKTESTING_API shared_ptr<Analyzer>& BaseEngine::analyzer_ =
    Analyzer::GetAnalyzer();
BACKTESTING_API shared_ptr<BarHandler>& BaseEngine::bar_ =
    BarHandler::GetBarHandler();
BACKTESTING_API shared_ptr<Config> BaseEngine::config_;
BACKTESTING_API shared_ptr<Logger>& BaseEngine::logger_ = Logger::GetLogger();
BACKTESTING_API vector<json> BaseEngine::funding_rates_;
BACKTESTING_API vector<string> BaseEngine::funding_rates_paths_;
BACKTESTING_API json BaseEngine::exchange_info_;
BACKTESTING_API string BaseEngine::exchange_info_path_;
BACKTESTING_API json BaseEngine::leverage_bracket_;
BACKTESTING_API string BaseEngine::leverage_bracket_path_;
BACKTESTING_API mutex BaseEngine::json_file_cache_mutex_;
BACKTESTING_API unordered_map<string, pair<BaseEngine::JsonFileStamp, json>>
    BaseEngine::json_file_cache_;

void BaseEngine::AddExchangeInfo(const string& exchange_info_path) {
  ifstream file(exchange_info_path, ios::binary);

  if (!filesystem::exists(exchange_info_path)) {
    throw runtime_error(format("거래소 정보 파일 [{}]이(가) 존재하지 않습니다.",
                               exchange_info_path));
  }

  if (!file.is_open()) {
    throw runtime_error(format("거래소 정보 파일 [{}]을(를) 열 수 없습니다.",
                               exchange_info_path));
  }

  if (file.peek() == ifstream::traits_type::eof()) {
    throw runtime_error(format("거래소 정보 파일 [{}]이(가) 비어있습니다.",
                               exchange_info_path));
  }

  try {
    exchange_info_ = TakeJsonFile(exchange_info_path, file);
    exchange_info_path_ = exchange_info_path;
  } catch (const json::parse_error& e) {
    // JSON 파싱 오류 처리
    logger_->Log(
        ERROR_L,
        format("거래소 정보 파일 [{}]의 Json 형식이 유효하지 않습니다.",
               exchange_info_path),
        __FILE__, __LINE__, true);

    throw runtime_error(e.what());
  }

  file.close();

  logger_->Log(INFO_L, "거래소 정보가 엔진에 추가되었습니다.", __FILE__,
               __LINE__, true);
}

void BaseEngine::AddLeverageBracket(const string& leverage_bracket_path) {
  ifstream file(leverage_bracket_path, ios::binary);

  if (!filesystem::exists(leverage_bracket_path)) {
    throw runtime_error(
        format("레버리지 구간 파일 [{}]이(가) 존재하지 않습니다.",
               leverage_bracket_path));
  }

  if (!file.is_open()) {
    throw runtime_error(format("레버리지 구간 파일 [{}]을(를) 열 수 없습니다.",
                               leverage_bracket_path));
  }

  if (file.peek() == ifstream::traits_type::eof()) {
    throw runtime_error(format("레버리지 구간 파일 [{}]이(가) 비어있습니다.",
                               leverage_bracket_path));
  }

  try {
    leverage_bracket_ = TakeJsonFile(leverage_bracket_path, file);
    leverage_bracket_path_ = leverage_bracket_path;
  } catch (const json::parse_error& e) {
    // JSON 파싱 오류 처리
    logger_->Log(
        ERROR_L,
        format("레버리지 구간 파일 [{}]의 Json 형식이 유효하지 않습니다.",
               leverage_bracket_path),
        __FILE__, __LINE__, true);

    throw runtime_error(e.what());
  }

  file.close();

  logger_->Log(INFO_L, "레버리지 구간이 엔진에 추가되었습니다.", __FILE__,
               __LINE__, true);
}

void BaseEngine::AddFundingRates(const vector<string>& symbol_names,
                                 const string& funding_rates_directory) {
  if (!filesystem::exists(funding_rates_directory)) {
    throw runtime_error(format("펀딩 비율 폴더 [{}]이(가) 존재하지 않습니다.",
                               funding_rates_directory));
  }

  for (const auto& symbol_name : symbol_names) {
    const auto& funding_rate_path =
        format("{}/{}.json", funding_rates_directory, symbol_name);

    ifstream file(funding_rate_path, ios::binary);

    if (!filesystem::exists(funding_rate_path)) {
      throw runtime_error(format("펀딩 비율 파일 [{}]이(가) 존재하지 않습니다.",
                                 funding_rate_path));
    }

    if (!file.is_open()) {
      throw runtime_error(format("펀딩 비율 파일 [{}]을(를) 열 수 없습니다.",
                                 funding_rate_path));
    }

    if (file.peek() == ifstream::traits_type::eof()) {
      throw runtime_error(
          format("펀딩 비율 파일 [{}]이(가) 비어있습니다.", funding_rate_path));
    }

    try {
      funding_rates_.push_back(TakeJsonFile(funding_rate_path, file));
      funding_rates_paths_.push_back(funding_rate_path);
    } catch (const json::parse_error& e) {
      // JSON 파싱 오류 처리
      logger_->Log(
          ERROR_L,
          format("펀딩 비율 파일 [{}]의 Json 형식이 유효하지 않습니다.",
                 funding_rate_path),
          __FILE__, __LINE__, true);

      throw runtime_error(e.what());
    }

    file.close();
  }

  logger_->Log(INFO_L, "펀딩 비율이 엔진에 추가되었습니다.", __FILE__, __LINE__,
               true);
}

bool BaseEngine::IsEngineInitialized() const { return engine_initialized_; }

void BaseEngine::IncreaseWalletBalance(const double increase_balance) {
  if (IsLess(increase_balance, 0.0)) {
    logger_->Log(ERROR_L, "지갑 자금 증가가 실패했습니다.", __FILE__, __LINE__,
                 true);

    throw runtime_error(format(
        "지갑 자금 증가를 위해 주어진 [{}]는 0보다 크거나 같아야 합니다.",
        FormatDollar(increase_balance, true)));
  }

  wallet_balance_ += increase_balance;
}

void BaseEngine::DecreaseWalletBalance(const double decrease_balance) {
  if (IsLess(decrease_balance, 0.0)) {
    logger_->Log(ERROR_L, "지갑 자금 감소가 실패했습니다.", __FILE__, __LINE__,
                 true);

    throw runtime_error(format(
        "지갑 자금 감소를 위해 주어진 [{}]는 0보다 크거나 같아야 합니다.",
        FormatDollar(decrease_balance, true)));
  }

  if (IsGreater(decrease_balance, wallet_balance_)) {
    logger_->Log(ERROR_L, "지갑 자금 감소가 실패했습니다.", __FILE__, __LINE__,
                 true);

    throw runtime_error(
        format("지갑 자금 감소를 위해 주어진 [{}]는 지갑 자금 [{}]를 초과할 수 "
               "없습니다.",
               FormatDollar(decrease_balance, true),
               FormatDollar(wallet_balance_, true)));
  }

  wallet_balance_ -= decrease_balance;
}

void BaseEngine::IncreaseUsedMargin(const double increase_margin) {
  if (IsLessOrEqual(increase_margin, 0.0)) {
    logger_->Log(ERROR_L, "사용한 마진 증가가 실패했습니다.", __FILE__,
                 __LINE__, true);

    throw runtime_error(
        format("사용한 마진 증가를 위해 주어진 [{}]는 양수로 지정해야 합니다.",
               FormatDollar(increase_margin, true)));
  }

  if (const double sum_used_margin = used_margin_ + increase_margin;
      IsGreater(sum_used_margin, wallet_balance_)) {
    logger_->Log(ERROR_L, "사용한 마진 증가가 실패했습니다.", __FILE__,
                 __LINE__, true);

    throw runtime_error(format(
        "사용한 마진 [{}]와 증가할 마진 [{}]의 합 [{}]는 "
        "지갑 자금 [{}]를 초과할 수 없습니다.",
        FormatDollar(used_margin_, true), FormatDollar(increase_margin, true),
        FormatDollar(sum_used_margin, true),
        FormatDollar(wallet_balance_, true)));
  }

  used_margin_ += increase_margin;
}

void BaseEngine::DecreaseUsedMargin(const double decrease_margin) {
  if (IsLess(decrease_margin, 0.0)) {
    logger_->Log(ERROR_L, "사용한 마진 감소가 실패했습니다.", __FILE__,
                 __LINE__, true);

    throw runtime_error(format(
        "사용한 마진 감소를 위해 주어진 [{}]는 음수로 지정할 수 없습니다.",
        FormatDollar(decrease_margin, true)));
  }

  // 마이너스는 부동 소수점 오류이므로 0으로 클리핑
  if (IsGreater(decrease_margin, used_margin_)) {
    logger_->Log(WARN_L,
                 format("사용한 마진 감소를 위해 주어진 [{}]가 사용한 마진 "
                        "[{}]를 초과하므로 [$0.00]로 조정합니다.",
                        FormatDollar(decrease_margin, true),
                        FormatDollar(used_margin_, true)),
                 __FILE__, __LINE__, true);
    used_margin_ = 0.0;
    return;
  }

  // 감소할 마진이 현재 사용한 마진과 같으면 0으로 설정 (부동 소수점 오차 방지)
  if (IsEqual(decrease_margin, used_margin_)) {
    used_margin_ = 0.0;
  } else {
    used_margin_ -= decrease_margin;
  }
}

void BaseEngine::SetBankruptcy() { is_bankruptcy_ = true; }

SymbolInfo BaseEngine::GetSymbolInfo(const int symbol_idx) const {
  if (symbol_idx < 0 || symbol_idx >= trading_bar_num_symbols_) {
    throw runtime_error(
        format("심볼 정보를 얻기 위하여 지정된 심볼 인덱스 [{}]이(가) 0 "
               "미만이거나 최대 인덱스 [{}]을(를) 초과했습니다.",
               symbol_idx, trading_bar_num_symbols_ - 1));
  }

  return symbol_info_[symbol_idx];
}

shared_ptr<Config>& BaseEngine::GetConfig() { return config_; }

void BaseEngine::UpdateStatistics() {
  max_wallet_balance_ = IsGreater(wallet_balance_, max_wallet_balance_)
                            ? wallet_balance_
                            : max_wallet_balance_;
  drawdown_ = (1 - wallet_balance_ / max_wallet_balance_) * 100;
  max_drawdown_ =
      IsGreater(drawdown_, max_drawdown_) ? drawdown_ : max_drawdown_;
}

void BaseEngine::ResetBaseEngine() {
  config_.reset();

  engine_initialized_ = false;

  trading_bar_num_symbols_ = 0;
  trading_bar_timeframe_.clear();
  trading_bar_time_diff_ = 0;
  magnifier_bar_time_diff_ = 0;
  reference_bar_time_diff_.clear();

  // 파싱한 Json은 다음 실행에서 재사용할 수 있도록 캐시에 돌려줌
  if (!exchange_info_path_.empty()) {
    ReturnJsonFile(exchange_info_path_, std::move(exchange_info_));
  }

  if (!leverage_bracket_path_.empty()) {
    ReturnJsonFile(leverage_bracket_path_, std::move(leverage_bracket_));
  }

  for (size_t idx = 0;
       idx < funding_rates_.size() && idx < funding_rates_paths_.size();
       idx++) {
    ReturnJsonFile(funding_rates_paths_[idx], std::move(funding_rates_[idx]));
  }

  exchange_info_.clear();
  exchange_info_path_.clear();
  leverage_bracket_.clear();
  leverage_bracket_path_.clear();
  funding_rates_.clear();
  funding_rates_paths_.clear();

  symbol_info_.clear();
  strategy_.reset();
  indicators_.clear();

  wallet_balance_ = NAN;
  used_margin_ = 0;
  available_balance_ = NAN;
  is_bankruptcy_ = false;
  max_wallet_balance_ = NAN;
  drawdown_ = 0;
  max_drawdown_ = 0;
}

json BaseEngine::TakeJsonFile(const string& file_path, ifstream& file) {
  // 캐시 항목과 비교할 파일 크기와 수정 시각
  error_code error;
  const auto size = filesystem::file_size(file_path, error);
  const auto write_time = filesystem::last_write_time(file_path, error);

  {
    lock_guard lock(json_file_cache_mutex_);
    if (const auto it = json_file_cache_.find(file_path);
        it != json_file_cache_.end()) {
      if (auto& [stamp, value] = it->second;
          !stamp.lent && stamp.size == size && stamp.write_time == write_time) {
        stamp.lent = true;
        return std::move(value);
      }
    }
  }

  // 파일의 남은 내용을 한 번에 읽어 파싱
  // (Json 파서가 스트림에서 한 글자씩 읽는 것보다 문자열에서 읽는 것이 빠름)
  const auto begin = file.tellg();
  file.seekg(0, ios::end);
  const auto end = file.tellg();
  file.seekg(begin);

  string content;
  if (begin >= 0 && end > begin) {
    content.resize(static_cast<size_t>(end - begin));
    file.read(content.data(), static_cast<streamsize>(content.size()));
    content.resize(static_cast<size_t>(file.gcount()));
  }

  json value = json::parse(content);

  lock_guard lock(json_file_cache_mutex_);
  json_file_cache_[file_path] = {JsonFileStamp{size, write_time, true}, json()};
  return value;
}

void BaseEngine::ReturnJsonFile(const string& file_path, json&& value) {
  lock_guard lock(json_file_cache_mutex_);
  if (const auto it = json_file_cache_.find(file_path);
      it != json_file_cache_.end()) {
    if (auto& [stamp, cached_value] = it->second;
        stamp.lent && !value.is_null()) {
      cached_value = std::move(value);
      stamp.lent = false;
    }
  }
}

}  // namespace backtesting::engine
