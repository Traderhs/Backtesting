// 표준 라이브러리
#include <algorithm>
#include <array>
#include <execution>
#include <format>
#include <memory>
#include <numeric>
#include <ranges>

// 외부 라이브러리
#include "arrow/array/array_primitive.h"
#include "arrow/io/file.h"
#include "arrow/record_batch.h"
#include "arrow/table.h"
#include "parquet/arrow/reader.h"
#include "parquet/file_reader.h"
#include "parquet/properties.h"

// 파일 헤더
#include "Engines/BarHandler.hpp"

// 내부 헤더
#include "Engines/Backtesting.hpp"
#include "Engines/BarData.hpp"
#include "Engines/DataUtils.hpp"
#include "Engines/Exception.hpp"
#include "Engines/Logger.hpp"
#include "Engines/TimeUtils.hpp"

// 네임 스페이스
namespace backtesting {
using namespace bar;
using namespace exception;
using namespace logger;
using namespace utils;
}  // namespace backtesting

namespace backtesting::bar {

BarHandler::BarHandler()
    : current_bar_data_type_(TRADING), current_symbol_index_(-1) {}
void BarHandler::Deleter::operator()(const BarHandler* p) const { delete p; }

BACKTESTING_API mutex BarHandler::mutex_;
BACKTESTING_API shared_ptr<BarHandler> BarHandler::instance_;

shared_ptr<BarHandler>& BarHandler::GetBarHandler() {
  lock_guard lock(mutex_);  // 스레드에서 안전하게 접근하기 위해 mutex 사용

  // 인스턴스가 생성됐는지 확인
  if (!instance_) {
    // 인스턴스가 생성되지 않았으면 생성 후 저장
    instance_ = shared_ptr<BarHandler>(new BarHandler(), Deleter());
  }

  return instance_;
}

void BarHandler::AddBarData(const vector<string>& symbol_names,
                            const vector<string>& file_paths,
                            const BarDataType bar_data_type,
                            const int open_time_column, const int open_column,
                            const int high_column, const int low_column,
                            const int close_column, const int volume_column,
                            const int close_time_column) {
  if (symbol_names.size() != file_paths.size()) {
    throw InvalidValue(format(
        "심볼 이름의 개수({}개)와 파일 경로의 개수({}개)가 일치하지 않습니다.",
        symbol_names.size(), file_paths.size()));
  }

  if (symbol_names.empty()) {
    return;
  }

  // 로그용 바 데이터 타입 문자열
  string bar_data_type_str;
  switch (bar_data_type) {
    case TRADING: {
      bar_data_type_str = "트레이딩 및 참조";
      break;
    }
    case MAGNIFIER: {
      bar_data_type_str = "돋보기";
      break;
    }
    case REFERENCE: {
      bar_data_type_str = "참조";
      break;
    }
    case MARK_PRICE: {
      bar_data_type_str = "마크 가격";
    }
  }

  logger_->Log(INFO_L,
               format("{} 바 데이터 추가를 시작합니다.", bar_data_type_str),
               __FILE__, __LINE__, true);

  // 지정된 인덱스 순서의 열
  const array columns = {open_time_column, open_column,  high_column,
                         low_column,       close_column, volume_column,
                         close_time_column};

  // 마크 가격의 거래량은 엔진에서 사용하지 않으므로 읽지 않음 (0으로 채움)
  const bool read_volume = bar_data_type != MARK_PRICE;

  // 심볼별 읽기 결과를 저장할 구조체
  struct LoadedBarData {
    BarVector bars;
    string timeframe;
    bool success = false;
    string error_message;
  };

  const size_t num_symbols = symbol_names.size();
  vector<LoadedBarData> loaded_bar_data(num_symbols);
  vector<size_t> indices(num_symbols);
  iota(indices.begin(), indices.end(), 0);

  // 병렬 처리: 파일마다 바 배열로 바로 읽고 타임프레임 계산 및 검증
  for_each(
      execution::par, indices.begin(), indices.end(),
      [&](const size_t symbol_idx) {
        auto& loaded = loaded_bar_data[symbol_idx];

        try {
          RET_IF_STOP_REQUESTED()

          // 파일의 바 열들을 작은 배치 단위로 읽어 바 배열로 바로 변환
          // - 파일 전체를 Arrow 테이블로 읽은 뒤 복사하지 않으므로,
          //   로딩 중 최대 메모리는 바 배열 + 배치 하나 크기로 제한됨
          // - 배치 버퍼가 작아 힙에서 재사용되므로,
          //   행 그룹마다 큰 버퍼를 새로 할당하며 생기는
          //   페이지 폴트(커널 시간)가 없음
          // - 파일은 작은 버퍼 스트림으로 순차 읽기
          //   (메모리 맵 페이지 폴트 방지)
          // - 여러 파일을 병렬로 읽으므로 파일 하나는 단일 스레드로 디코딩
          const auto& file_path = file_paths[symbol_idx];

          // 파일 열기
          const auto& file_result = arrow::io::ReadableFile::Open(file_path);

          if (!file_result.ok()) {
            string log_path = file_path;
            ranges::replace(log_path, '\\', '/');

            throw runtime_error(
                format("Parquet 파일 [{}]을(를) 열 수 없습니다.", log_path));
          }

          // Parquet Reader 속성 (작은 버퍼로 순차 읽기)
          parquet::ReaderProperties reader_props =
              parquet::default_reader_properties();
          reader_props.enable_buffered_stream();
          reader_props.set_buffer_size(1 << 20);  // 1MB

          // Arrow Reader 속성
          // (작은 배치, 파일 단위 병렬이므로 내부 스레드 미사용)
          constexpr int64_t batch_rows = 32768;
          parquet::ArrowReaderProperties arrow_props;
          arrow_props.set_use_threads(false);
          arrow_props.set_batch_size(batch_rows);
          arrow_props.set_pre_buffer(false);  // 파일 전체를 미리 읽어 두지 않음

          unique_ptr<parquet::arrow::FileReader> reader;
          PARQUET_THROW_NOT_OK(parquet::arrow::FileReader::Make(
              arrow::default_memory_pool(),
              parquet::ParquetFileReader::Open(file_result.ValueOrDie(),
                                               reader_props),
              arrow_props, &reader));

          // 열 인덱스와 데이터 타입 검사
          shared_ptr<arrow::Schema> schema;
          PARQUET_THROW_NOT_OK(reader->GetSchema(&schema));

          constexpr const char* column_names[7] = {
              "Open Time", "Open",   "High",      "Low",
              "Close",     "Volume", "Close Time"};

          for (int column_order = 0; column_order < 7; column_order++) {
            const int column = columns[column_order];

            if (column < 0 || column >= schema->num_fields()) {
              throw InvalidValue(format(
                  "[{}] 데이터로 지정된 열 인덱스 [{}]이(가) 데이터 열 범위 "
                  "[0 - {}]를 벗어났습니다.",
                  column_names[column_order], column,
                  schema->num_fields() - 1));
            }

            const bool is_time_column = column_order == 0 || column_order == 6;
            if (const auto type_id = schema->field(column)->type()->id();
                is_time_column ? type_id != arrow::Type::INT64
                               : type_id != arrow::Type::DOUBLE) {
              throw InvalidValue(format(
                  "[{}] 데이터로 사용되는 인덱스 {}의 데이터 타입이 {}이(가) "
                  "아닙니다. 현재 타입: {}",
                  column_names[column_order], column,
                  is_time_column ? "Int64_t" : "Double",
                  schema->field(column)->type()->ToString()));
            }
          }

          // 읽을 열 목록 (중복 제거)과 각 바 항목의 배치 내 열 위치
          vector<int> read_columns;
          array<int, 7> batch_positions{};
          batch_positions.fill(-1);

          for (int column_order = 0; column_order < 7; column_order++) {
            if (column_order == 5 && !read_volume) {
              continue;
            }

            const auto it = ranges::find(read_columns, columns[column_order]);
            batch_positions[column_order] =
                static_cast<int>(it - read_columns.begin());

            if (it == read_columns.end()) {
              read_columns.push_back(columns[column_order]);
            }
          }

          vector<int> row_groups(reader->num_row_groups());
          iota(row_groups.begin(), row_groups.end(), 0);

          auto batch_reader_result =
              reader->GetRecordBatchReader(row_groups, read_columns);
          if (!batch_reader_result.ok()) {
            throw runtime_error(batch_reader_result.status().ToString());
          }

          const auto batch_reader = std::move(batch_reader_result).ValueOrDie();

          const int64_t total_rows =
              reader->parquet_reader()->metadata()->num_rows();
          BarVector bars(static_cast<size_t>(total_rows));

          int64_t offset = 0;
          while (true) {
            shared_ptr<arrow::RecordBatch> batch;
            if (const auto status = batch_reader->ReadNext(&batch);
                !status.ok()) {
              throw runtime_error(status.ToString());
            }

            if (batch == nullptr) {
              break;
            }

            const int64_t num_rows = batch->num_rows();
            if (offset + num_rows > total_rows) [[unlikely]] {
              throw runtime_error(
                  format("Parquet 파일 [{}]의 행 수가 메타데이터와 다릅니다.",
                         file_path));
            }

            const auto int64_values = [&](const int column_order) {
              return static_pointer_cast<arrow::Int64Array>(
                         batch->column(batch_positions[column_order]))
                  ->raw_values();
            };

            const auto double_values = [&](const int column_order) {
              return static_pointer_cast<arrow::DoubleArray>(
                         batch->column(batch_positions[column_order]))
                  ->raw_values();
            };

            const int64_t* open_time_data = int64_values(0);
            const double* open_data = double_values(1);
            const double* high_data = double_values(2);
            const double* low_data = double_values(3);
            const double* close_data = double_values(4);
            const double* volume_data =
                read_volume ? double_values(5) : nullptr;
            const int64_t* close_time_data = int64_values(6);

            Bar* target = bars.data() + offset;

            if (volume_data != nullptr) {
              for (int64_t row = 0; row < num_rows; row++) {
                target[row] = {open_time_data[row], open_data[row],
                               high_data[row],      low_data[row],
                               close_data[row],     volume_data[row],
                               close_time_data[row]};
              }
            } else {
              for (int64_t row = 0; row < num_rows; row++) {
                target[row] = {open_time_data[row], open_data[row],
                               high_data[row],      low_data[row],
                               close_data[row],     0.0,
                               close_time_data[row]};
              }
            }

            offset += num_rows;
          }

          if (offset != total_rows) [[unlikely]] {
            throw runtime_error(format(
                "Parquet 파일 [{}]에서 읽은 행 수가 메타데이터와 다릅니다.",
                file_path));
          }

          loaded.bars = std::move(bars);

          if (loaded.bars.empty()) {
            throw runtime_error("바 데이터가 비어있습니다.");
          }

          // 타임프레임 계산
          loaded.timeframe = CalculateTimeframe(loaded.bars);

          // 타임프레임 유효성 검증
          IsValidTimeframeBetweenBars(loaded.timeframe, bar_data_type);

          loaded.success = true;
        } catch (const std::exception& e) {
          loaded.success = false;
          loaded.error_message = e.what();
        } catch (...) {
          loaded.success = false;
          loaded.error_message = "알 수 없는 오류가 발생했습니다.";
        }
      });

  // 순차적으로 데이터 추가
  for (size_t symbol_idx = 0; symbol_idx < num_symbols; symbol_idx++) {
    BRK_IF_STOP_REQUESTED()

    auto& loaded = loaded_bar_data[symbol_idx];
    if (!loaded.success) {
      throw runtime_error(format("[{}] {}", symbol_names[symbol_idx],
                                 loaded.error_message.empty()
                                     ? "파일 읽기 실패"
                                     : loaded.error_message));
    }

    const auto& symbol_name = symbol_names[symbol_idx];
    const auto& file_path = file_paths[symbol_idx];
    const auto& bar_data_timeframe = loaded.timeframe;

    // 로그용 데이터 기간 (바 배열 이동 전 저장)
    const int64_t first_open_time = loaded.bars.front().open_time;
    const int64_t last_close_time = loaded.bars.back().close_time;

    switch (bar_data_type) {
      case TRADING: {
        // 트레이딩 바와 같은 타임프레임의 참조 바는 같은 데이터이므로
        // 복사하지 않고 트레이딩 바 데이터를 공유 (인덱스는 따로 진행)
        if (const auto& timeframe_it =
                reference_bar_data_.find(bar_data_timeframe);
            timeframe_it == reference_bar_data_.end()) {
          reference_bar_data_[bar_data_timeframe] = trading_bar_data_;
        }

        if (const auto& reference_bar_data =
                reference_bar_data_[bar_data_timeframe];
            reference_bar_data == trading_bar_data_) {
          trading_bar_data_->SetBarData(symbol_name, bar_data_timeframe,
                                        file_path, std::move(loaded.bars));
        } else {
          // 같은 타임프레임의 참조 바가 먼저 따로 추가된 경우는 복사
          trading_bar_data_->SetBarData(symbol_name, bar_data_timeframe,
                                        file_path, BarVector(loaded.bars));
          reference_bar_data->SetBarData(symbol_name, bar_data_timeframe,
                                         file_path, std::move(loaded.bars));
        }

        trading_index_.push_back(0);
        reference_index_[bar_data_timeframe].push_back(0);
        break;
      }

      case MAGNIFIER: {
        magnifier_bar_data_->SetBarData(symbol_name, bar_data_timeframe,
                                        file_path, std::move(loaded.bars));

        magnifier_index_.push_back(0);
        break;
      }

      case REFERENCE: {
        if (const auto& timeframe_it =
                reference_bar_data_.find(bar_data_timeframe);
            timeframe_it == reference_bar_data_.end()) {
          reference_bar_data_[bar_data_timeframe] =
              make_shared<BarData>("참조");
        } else if (timeframe_it->second == trading_bar_data_) {
          // 트레이딩 바와 공유하던 참조 바에 추가하는 경우는,
          // 트레이딩 바 데이터가 바뀌지 않도록 공유를 풀고 별도 복사본에 추가
          const auto copied_bar_data = make_shared<BarData>("참조");
          for (int copied_symbol_idx = 0;
               copied_symbol_idx < trading_bar_data_->GetNumSymbols();
               copied_symbol_idx++) {
            const auto num_bars =
                trading_bar_data_->GetNumBars(copied_symbol_idx);
            BarVector copied_bars(num_bars);
            for (size_t bar_idx = 0; bar_idx < num_bars; bar_idx++) {
              copied_bars[bar_idx] =
                  trading_bar_data_->GetBar(copied_symbol_idx, bar_idx);
            }

            copied_bar_data->SetBarData(
                trading_bar_data_->GetSafeSymbolName(copied_symbol_idx),
                bar_data_timeframe,
                trading_bar_data_->GetBarDataPath(copied_symbol_idx),
                std::move(copied_bars));
          }

          timeframe_it->second = copied_bar_data;
        }

        reference_bar_data_[bar_data_timeframe]->SetBarData(
            symbol_name, bar_data_timeframe, file_path, std::move(loaded.bars));

        reference_index_[bar_data_timeframe].push_back(0);
        break;
      }

      case MARK_PRICE: {
        mark_price_bar_data_->SetBarData(symbol_name, bar_data_timeframe,
                                         file_path, std::move(loaded.bars));

        mark_price_index_.push_back(0);
        break;
      }
    }

    // 이동 후 남은 바 배열 메모리 해제
    loaded.bars = BarVector();

    logger_->Log(
        INFO_L,
        format("[{} - {}] 기간의 [{} {}]이(가) {} 바 데이터로 추가되었습니다.",
               UtcTimestampToUtcDatetime(first_open_time),
               UtcTimestampToUtcDatetime(last_close_time), symbol_name,
               bar_data_timeframe, bar_data_type_str),
        __FILE__, __LINE__, true);
  }
}

void BarHandler::ProcessBarIndex(const BarDataType bar_data_type,
                                 const string& timeframe, const int symbol_idx,
                                 const int64_t target_close_time) {
  AdvanceBarIndex(*GetBarData(bar_data_type, timeframe),
                  GetBarIndices(bar_data_type, timeframe)[symbol_idx],
                  symbol_idx, target_close_time);
}

size_t BarHandler::AdvanceBarIndex(BarData& bar_data, size_t& bar_idx,
                                   const int symbol_idx,
                                   const int64_t target_close_time) {
  const auto max_bar_idx = bar_data.GetNumBars(symbol_idx) - 1;

  // 최대 인덱스 이후로는 이동 불가
  while (bar_idx != max_bar_idx) {
    if (const auto next_close_time =
            bar_data.GetBar(symbol_idx, bar_idx + 1).close_time;
        next_close_time < target_close_time) {
      // 다음 바의 Close Time이 Target Close Time보다 작으면
      // 인덱스 증가 후 반복
      bar_idx++;
    } else {
      // 다음 바의 Close Time이 Target Close Time과 같으면 인덱스 증가 후 탈출,
      // 크면 증가하지 않고 종료
      if (next_close_time == target_close_time) {
        bar_idx++;
      }

      break;
    }
  }

  return bar_idx;
}

void BarHandler::ProcessBarIndices(const BarDataType bar_data_type,
                                   const string& timeframe,
                                   const int64_t target_close_time) {
  const auto num_symbols =
      GetBarData(bar_data_type, timeframe)->GetNumSymbols();
  for (int symbol_idx = 0; symbol_idx < num_symbols; symbol_idx++) {
    ProcessBarIndex(bar_data_type, timeframe, symbol_idx, target_close_time);
  }
}

void BarHandler::SetCurrentBarDataType(const BarDataType bar_data_type,
                                       const string& timeframe) {
  current_bar_data_type_ = bar_data_type;

  if (bar_data_type == REFERENCE) {
    IsValidReferenceBarTimeframe(timeframe);

    current_reference_timeframe_ = timeframe;
  }
}

void BarHandler::SetCurrentSymbolIndex(const int symbol_index) {
  current_symbol_index_ = symbol_index;
}

void BarHandler::SetCurrentBarIndex(const size_t bar_index) {
  switch (current_bar_data_type_) {
    case TRADING: {
      trading_index_[current_symbol_index_] = bar_index;
      return;
    }

    case MAGNIFIER: {
      magnifier_index_[current_symbol_index_] = bar_index;
      return;
    }

    case REFERENCE: {
      reference_index_[current_reference_timeframe_][current_symbol_index_] =
          bar_index;
      return;
    }

    case MARK_PRICE: {
      mark_price_index_[current_symbol_index_] = bar_index;
    }
  }
}

size_t BarHandler::IncreaseBarIndex(const BarDataType bar_data_type,
                                    const string& timeframe,
                                    const int symbol_index) {
  switch (bar_data_type) {
    case TRADING: {
      return ++trading_index_[symbol_index];
    }

    case MAGNIFIER: {
      return ++magnifier_index_[symbol_index];
    }

    case REFERENCE: {
      return ++reference_index_[timeframe][symbol_index];
    }

    case MARK_PRICE: {
      return ++mark_price_index_[symbol_index];
    }
  }

  [[unlikely]] throw;
}

BarDataType BarHandler::GetCurrentBarDataType() const {
  return current_bar_data_type_;
}

string BarHandler::GetCurrentReferenceTimeframe() const {
  return current_reference_timeframe_;
}

int BarHandler::GetCurrentSymbolIndex() const { return current_symbol_index_; }

size_t BarHandler::GetCurrentBarIndex() {
  switch (current_bar_data_type_) {
    case TRADING: {
      return trading_index_[current_symbol_index_];
    }

    case MAGNIFIER: {
      return magnifier_index_[current_symbol_index_];
    }

    case REFERENCE: {
      return reference_index_[current_reference_timeframe_]
                             [current_symbol_index_];
    }

    case MARK_PRICE: {
      return mark_price_index_[current_symbol_index_];
    }
  }

  return SIZE_MAX;
}

void BarHandler::ResetBarHandlerState() {
  lock_guard lock(mutex_);

  ResetBaseBarHandlerState();

  current_bar_data_type_ = TRADING;
  current_symbol_index_ = -1;
  current_reference_timeframe_.clear();
}

void BarHandler::ResetBarHandler() {
  lock_guard lock(mutex_);

  ResetBaseBarHandler();

  if (instance_) {
    instance_.reset();
    instance_ = shared_ptr<BarHandler>(new BarHandler(), Deleter());
  }
}

string BarHandler::CalculateTimeframe(const BarVector& bars) {
  const auto num_bars = static_cast<int64_t>(bars.size());

  // 앞뒤 10개 데이터를 비교해서 타임프레임을 구함
  vector<int64_t> time_diffs;

  // 앞 10개 차이 계산
  for (int64_t i = 1; i <= 10 && i < num_bars; i++) {
    time_diffs.push_back(bars[i].open_time - bars[i - 1].open_time);
  }

  // 뒤 10개 차이 계산
  for (int64_t i = num_bars - 1; i >= num_bars - 10 && i > 0; i--) {
    time_diffs.push_back(bars[i].open_time - bars[i - 1].open_time);
  }

  // 최빈값 계산
  unordered_map<int64_t, int> freq_map;
  for (const auto& diff : time_diffs) {
    ++freq_map[diff];
  }

  // 최빈값 찾기
  int64_t most_frequent_diff = 0;
  int max_count = 0;
  for (const auto& [diff, count] : freq_map) {
    if (count > max_count) {
      most_frequent_diff = diff;
      max_count = count;
    }
  }

  // 최빈값을 포맷하여 리턴
  return FormatTimeframe(most_frequent_diff);
}

void BarHandler::IsValidTimeframeBetweenBars(const string& timeframe,
                                             const BarDataType bar_data_type) {
  const auto parsed_bar_data_tf = ParseTimeframe(timeframe);

  switch (bar_data_type) {
    case TRADING: {
      if (const string& magnifier_tf = magnifier_bar_data_->GetTimeframe();
          !magnifier_tf.empty()) {
        const auto parsed_magnifier_tf = ParseTimeframe(magnifier_tf);

        if (parsed_magnifier_tf >= parsed_bar_data_tf) {
          throw InvalidValue(
              format("주어진 트레이딩 바 데이터 타임프레임 [{}]은(는) "
                     "돋보기 바 데이터 타임프레임 [{}]보다 높아야합니다.",
                     timeframe, magnifier_tf));
        }

        if (parsed_bar_data_tf % parsed_magnifier_tf != 0) {
          throw InvalidValue(
              format("주어진 트레이딩 바 데이터 타임프레임 [{}]은(는) "
                     "돋보기 바 데이터 타임프레임 [{}]의 배수여야 합니다.",
                     timeframe, magnifier_tf));
        }
      }

      for (const auto& reference_tf : views::keys(reference_bar_data_)) {
        const auto parsed_reference_tf = ParseTimeframe(reference_tf);

        if (parsed_reference_tf < parsed_bar_data_tf) {
          throw InvalidValue(format(
              "주어진 트레이딩 바 데이터 타임프레임 [{}]은(는) "
              "참조 바 데이터 타임프레임 [{}]와(과) 같거나 낮아야합니다.",
              timeframe, reference_tf));
        }

        if (parsed_reference_tf % parsed_bar_data_tf != 0) {
          throw InvalidValue(
              format("주어진 트레이딩 바 데이터 타임프레임 [{}]은(는) "
                     "참조 바 데이터 타임프레임 [{}]의 약수여야 합니다.",
                     timeframe, reference_tf));
        }
      }

      return;
    }

    case MAGNIFIER: {
      if (const string& trading_tf = trading_bar_data_->GetTimeframe();
          !trading_tf.empty()) {
        const auto parsed_trading_tf = ParseTimeframe(trading_tf);

        if (parsed_trading_tf <= parsed_bar_data_tf) {
          throw InvalidValue(
              format("주어진 돋보기 바 데이터 타임프레임 [{}]은(는) "
                     "트레이딩 바 데이터 타임프레임 [{}]보다 낮아야합니다.",
                     timeframe, trading_tf));
        }

        if (parsed_trading_tf % parsed_bar_data_tf != 0) {
          throw InvalidValue(
              format("주어진 돋보기 바 데이터 타임프레임 [{}]은(는) "
                     "트레이딩 바 데이터 타임프레임 [{}]의 약수여야 합니다.",
                     timeframe, trading_tf));
        }
      }

      for (const auto& reference_tf : views::keys(reference_bar_data_)) {
        if (ParseTimeframe(reference_tf) <= parsed_bar_data_tf) {
          throw InvalidValue(
              format("주어진 돋보기 바 데이터 타임프레임 [{}]은(는) "
                     "참조 바 데이터 타임프레임 [{}]보다 낮아야합니다.",
                     timeframe, reference_tf));
        }
      }

      return;
    }

    case REFERENCE: {
      if (const auto& trading_tf = trading_bar_data_->GetTimeframe();
          !trading_tf.empty()) {
        const auto parsed_trading_tf = ParseTimeframe(trading_tf);

        if (parsed_trading_tf > parsed_bar_data_tf) {
          throw InvalidValue(
              format("주어진 참조 바 데이터 타임프레임 [{}]은(는) 트레이딩 바 "
                     "데이터 타임프레임 [{}]와(과) 같거나 높아야합니다.",
                     timeframe, trading_tf));
        }

        if (parsed_bar_data_tf % parsed_trading_tf != 0) {
          throw InvalidValue(
              format("주어진 참조 바 데이터 타임프레임 [{}]은(는) 트레이딩 바 "
                     "데이터 타임프레임 [{}]의 배수여야 합니다.",
                     timeframe, trading_tf));
        }
      }

      if (const auto& magnifier_tf = magnifier_bar_data_->GetTimeframe();
          !magnifier_tf.empty() &&
          ParseTimeframe(magnifier_tf) >= parsed_bar_data_tf) {
        throw InvalidValue(
            format("주어진 참조 바 데이터 타임프레임 [{}]은(는) 돋보기 바 "
                   "데이터 타임프레임 [{}]보다 높아야합니다.",
                   timeframe, magnifier_tf));
      }

      return;
    }

    case MARK_PRICE: {
      // 바 데이터 추가 시점에는 돋보기 기능 사용 여부를 알 수 없으므로
      // 트레이딩 또는 돋보기 타임프레임 중 하나만 같아도 일단 통과
      const auto& trading_tf = trading_bar_data_->GetTimeframe();
      if (const auto& magnifier_tf = magnifier_bar_data_->GetTimeframe();
          !trading_tf.empty() && !magnifier_tf.empty()) {
        if (ParseTimeframe(trading_tf) != parsed_bar_data_tf &&
            ParseTimeframe(magnifier_tf) != parsed_bar_data_tf) {
          throw InvalidValue(
              format("주어진 마크 가격 바 데이터 타임프레임 [{}]은(는) "
                     "트레이딩 바 데이터 타임프레임 [{}] 또는 "
                     "돋보기 바 타임프레임 [{}]와(과) 같아야 합니다.",
                     timeframe, trading_tf, magnifier_tf));
        }
      }
    }
  }
}

void BarHandler::IsValidReferenceBarTimeframe(const string& timeframe) {
  if (const auto& timeframe_it = reference_bar_data_.find(timeframe);
      timeframe_it == reference_bar_data_.end()) {
    throw InvalidValue(format(
        "참조 바 데이터에 타임프레임 {}은(는) 존재하지 않습니다.", timeframe));
  }
}

}  // namespace backtesting::bar
