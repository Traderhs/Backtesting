// Windows API 충돌 방지
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#undef byte  // Windows에서 정의된 byte 매크로 제거
#endif

// 표준 라이브러리
#include <charconv>
#include <cstring>
#include <exception>
#include <filesystem>
#include <format>
#include <fstream>
#include <iostream>
#include <memory>
#include <mutex>
#include <vector>

// 파일 헤더
#include "Engines/Logger.hpp"

// 내부 헤더
#include "Engines/Backtesting.hpp"
#include "Engines/TimeUtils.hpp"

// 네임 스페이스
using namespace backtesting::utils;

namespace backtesting::logger {

// 로그 파일 버퍼가 이 크기를 넘으면 파일에 작성
static constexpr size_t kSinkFlushThreshold = 1 << 20;  // 1MB

// 트레이딩 바 헤더의 구분선 길이 (Engine::LogSeparator와 같은 길이)
static constexpr size_t kSeparatorLength = 217;

// 초기 로그 파일이 생성되는 임시 디렉터리
// (프로젝트 디렉터리 입력 전 로그가 생성되는 경우를 대비하여 임시 로그 저장)
static string temp_log_directory;

// 정적 멤버 변수 정의
BACKTESTING_API mutex Logger::mutex_;
BACKTESTING_API shared_ptr<Logger> Logger::instance_;
BACKTESTING_API string Logger::log_directory_;

// =============================================================================
void LogSink::Open(const string& path, const ios::openmode mode) {
  buffer_.clear();

  // 줄바꿈은 항상 LF로 기록 (텍스트 모드 CRLF 변환 방지)
  stream_.open(path, mode | ios::binary);

  // 자체 버퍼로 모아서 쓰므로 스트림 버퍼는 사용하지 않음
  stream_.rdbuf()->pubsetbuf(nullptr, 0);

  if (buffer_.capacity() < kSinkFlushThreshold) {
    buffer_.reserve(kSinkFlushThreshold + 64 * 1024);
  }
}

void LogSink::Close() {
  Flush();

  if (stream_.is_open()) {
    stream_.close();
  }
}

void LogSink::Append(const char* data, const size_t len) {
  // 닫힌 파일에 대한 로그는 기록하지 않음
  if (!stream_.is_open()) {
    return;
  }

  buffer_.append(data, len);

  if (buffer_.size() >= kSinkFlushThreshold) {
    Flush();
  }
}

void LogSink::Flush() {
  if (buffer_.empty()) {
    return;
  }

  if (stream_.is_open()) {
    stream_.write(buffer_.data(), static_cast<streamsize>(buffer_.size()));
    stream_.flush();
  }

  buffer_.clear();
}

// =============================================================================
const char* Logger::GetLevelString(const LogLevel level) {
  switch (level) {
    case INFO_L: {
      return "INFO";
    }

    case BALANCE_L: {
      return "BALANCE";
    }

    case WARN_L: {
      return "WARN";
    }

    case ERROR_L: {
      return "ERROR";
    }

    case DEBUG_L: {
      return "DEBUG";
    }

    default: {
      return "INFO";
    }
  }
}

const char* Logger::ExtractFilename(const char* filepath) {
  if (!filepath) {
    return "";
  }

  const char* filename = filepath;
  const char* p = filepath;

  while (*p) {
    if (*p == '/' || *p == '\\') {
      filename = p + 1;
    }

    ++p;
  }

  return filename;
}

void Logger::AppendFormattedMessage(string& buffer, const LogLevel level,
                                    const char* file, const int line,
                                    const char* message,
                                    const size_t message_len) {
  // "[TIME] [LEVEL] [filename:line] | message\n" 형식
  char time_buffer[32];
  const size_t time_len = FormatCurrentTimeFast(time_buffer);

  char line_buffer[16];
  const auto [line_end, ec] =
      to_chars(line_buffer, line_buffer + sizeof(line_buffer), line);

  const char* level_str = GetLevelString(level);
  const char* filename = ExtractFilename(file);

  buffer.push_back('[');
  buffer.append(time_buffer, time_len);
  buffer.append("] [");
  buffer.append(level_str);
  buffer.append("] [");
  buffer.append(filename);
  buffer.push_back(':');
  buffer.append(line_buffer, line_end);
  buffer.append("] | ");
  buffer.append(message, message_len);
  buffer.push_back('\n');
}

Logger::Logger(const string& debug_log_name, const string& info_log_name,
               const string& warn_log_name, const string& error_log_name,
               const string& backtesting_log_name)
    : backtesting_log_created_in_current_session_(false),
      has_pending_bar_header_(false),
      pending_bar_open_time_(0),
      pending_bar_file_(nullptr),
      pending_bar_line_(0) {
  // 로그 디렉터리가 아직 설정되지 않은 경우에는 임시 디렉터리에 로그를 생성
  // SetLogDirectory가 호출되면 임시 로그 파일들을 프로젝트의 Logs로 이동
  string initial_log_path;

  if (!log_directory_.empty()) {
    initial_log_path = log_directory_ + "/";
  } else {
    // 임시 로그 디렉터리 생성
    try {
      const auto tdir = filesystem::temp_directory_path();
      temp_log_directory = (tdir / "BacktestingLogs").string();

      if (!filesystem::exists(temp_log_directory)) {
        filesystem::create_directories(temp_log_directory);
      }
    } catch (...) {
      // 실패 시 백업으로 현재 디렉터리에 Logs 폴더를 만들어서 사용
      temp_log_directory = "./Logs";

      if (!filesystem::exists(temp_log_directory)) {
        filesystem::create_directories(temp_log_directory);
      }
    }

    initial_log_path = temp_log_directory + "/";
  }

  debug_log_.Open(initial_log_path + debug_log_name, ios::app);
  info_log_.Open(initial_log_path + info_log_name, ios::app);
  warn_log_.Open(initial_log_path + warn_log_name, ios::app);
  error_log_.Open(initial_log_path + error_log_name, ios::app);

  const string backtesting_log_path = initial_log_path + backtesting_log_name;

  // 생성자는 새 프로그램 실행이므로 항상 새로 시작
  backtesting_log_.Open(backtesting_log_path, ios::out | ios::trunc);
  backtesting_log_temp_path_ = backtesting_log_path;
  backtesting_log_created_in_current_session_ = true;

  format_buffer_.reserve(4096);
}

Logger::~Logger() { Shutdown(); }

void Logger::Deleter::operator()(Logger* p) const {
  if (p) {
    p->Shutdown();

    delete p;
  }
}

void Logger::SetLogDirectory(const string& log_directory) {
  try {
    if (!filesystem::exists(log_directory)) {
      filesystem::create_directories(log_directory);
    }

    // 이전에 생성된 로거 인스턴스가 있으면 파일을 닫고
    // 현재 디렉토리의 로그 파일들을 새 디렉토리로 이동
    if (instance_) {
      lock_guard lock(instance_->write_mutex_);

      // 버퍼를 쓰고 파일을 전부 닫음
      instance_->debug_log_.Close();
      instance_->info_log_.Close();
      instance_->warn_log_.Close();
      instance_->error_log_.Close();
      instance_->backtesting_log_.Close();

      // 기본 파일 이름 설정
      const string& debug_name = "debug.log";
      const string& info_name = "info.log";
      const string& warn_name = "warn.log";
      const string& error_name = "error.log";
      const string& backtesting_name = "backtesting.log";

      // 기존 파일 이동 (현재 디렉토리에 있는 로그 파일을 새 디렉토리로 이동)
      const vector log_files = {debug_name, info_name, warn_name, error_name,
                                backtesting_name};

      for (const auto& file : log_files) {
        // 파일 후보 목록: 임시 로그 디렉터리와 현재 작업 디렉터리의 로그 폴더
        const vector src_candidates = {
            format("{}/{}", temp_log_directory, file), "./Logs/" + file};

        for (const auto& src : src_candidates) {
          if (src.empty()) {
            continue;
          }

          if (filesystem::exists(src)) {
            try {
              filesystem::rename(src, format("{}/{}", log_directory, file));

              break;  // 성공하면 다음 파일로
            } catch (const filesystem::filesystem_error& ex) {
              // 공유 위반은 무시하고 넘어감
              if (ex.code().value() == ERROR_SHARING_VIOLATION) {
                break;  // 처리 완료, 다음 파일로
              }

              // 기존 파일이 있다면 현재 파일 내용을 끝에 추가
              if (const string& target_path =
                      format("{}/{}", log_directory, file);
                  filesystem::exists(target_path)) {
                ofstream target_file(target_path, ios::app | ios::binary);
                ifstream source_file(src, ios::binary);

                target_file << source_file.rdbuf();
                target_file.close();
                source_file.close();
              } else {
                // 기존 파일이 없다면 단순 복사
                filesystem::copy_file(src, target_path);
              }

              filesystem::remove(src);

              break;  // 처리 완료, 다음 파일로
            }
          }
        }
      }

      // 새 위치에 파일 다시 열기
      instance_->debug_log_.Open(log_directory + "/" + debug_name, ios::app);
      instance_->info_log_.Open(log_directory + "/" + info_name, ios::app);
      instance_->warn_log_.Open(log_directory + "/" + warn_name, ios::app);
      instance_->error_log_.Open(log_directory + "/" + error_name, ios::app);

      // 백테스팅 로그 경로 업데이트
      instance_->backtesting_log_temp_path_ =
          log_directory + "/" + backtesting_name;

      // 현재 세션에서 생성된 로그라면 내용 보존, 아니라면 새로 시작
      const ios::openmode mode =
          instance_->backtesting_log_created_in_current_session_
              ? ios::app
              : ios::out | ios::trunc;

      instance_->backtesting_log_.Open(instance_->backtesting_log_temp_path_,
                                       mode);

      // 이제 현재 세션에서 관리되는 것으로 표시
      instance_->backtesting_log_created_in_current_session_ = true;
    }
  } catch (const exception& e) {
    instance_->Log(ERROR_L, "로그 폴더를 설정하는 중 오류가 발생했습니다.",
                   __FILE__, __LINE__, true);

    throw runtime_error(e.what());
  }

  log_directory_ = log_directory;
}

shared_ptr<Logger>& Logger::GetLogger(const string& debug_log_name,
                                      const string& info_log_name,
                                      const string& warn_log_name,
                                      const string& error_log_name,
                                      const string& backtesting_log_name) {
  if (!instance_) {
    lock_guard lock(mutex_);
    instance_ = shared_ptr<Logger>(
        new Logger(debug_log_name, info_log_name, warn_log_name, error_log_name,
                   backtesting_log_name),
        Deleter());
  }

  return instance_;
}

void Logger::Shutdown() {
  lock_guard lock(write_mutex_);

  debug_log_.Close();
  info_log_.Close();
  warn_log_.Close();
  error_log_.Close();
  backtesting_log_.Close();
}

void Logger::ResetLogger(const string& debug_log_name,
                         const string& info_log_name,
                         const string& warn_log_name,
                         const string& error_log_name,
                         const string& backtesting_log_name) {
  lock_guard lock(mutex_);

  if (instance_) {
    // 명시적으로 리소스 정리
    instance_->Shutdown();

    // 인스턴스 초기화
    instance_.reset();
    instance_ = shared_ptr<Logger>(
        new Logger(debug_log_name, info_log_name, warn_log_name, error_log_name,
                   backtesting_log_name),
        Deleter());
  }
}

void Logger::FlushAllBuffers() {
  lock_guard lock(write_mutex_);

  debug_log_.Flush();
  info_log_.Flush();
  warn_log_.Flush();
  error_log_.Flush();
  backtesting_log_.Flush();
}

void Logger::Log(const LogLevel& log_level, const string& message,
                 const char* file, const int line, const bool log_to_console) {
  lock_guard lock(write_mutex_);

  // 메시지 포맷팅 (재사용 버퍼)
  format_buffer_.clear();
  AppendFormattedMessage(format_buffer_, log_level, file, line, message.data(),
                         message.size());

  // 콘솔 출력 (필요한 경우만)
  if (log_to_console) [[unlikely]] {
    ConsoleLog(log_level, format_buffer_.data(), format_buffer_.size() - 1);
  }

  WriteLine(log_level, format_buffer_.data(), format_buffer_.size(),
            log_to_console);
}

void Logger::LogNoFormat(const LogLevel& log_level, const string& message,
                         const bool log_to_console) {
  lock_guard lock(write_mutex_);

  // 콘솔 출력 (필요한 경우만)
  if (log_to_console) [[unlikely]] {
    ConsoleLog(log_level, message.data(), message.size());
  }

  string formatted_message;
  formatted_message.reserve(message.size() + 1);
  formatted_message.append(message);
  formatted_message.push_back('\n');

  WriteLine(log_level, formatted_message.data(), formatted_message.size(),
            log_to_console);
}

void Logger::SetPendingBarHeader(const int64_t open_time, const char* file,
                                 const int line) {
  lock_guard lock(write_mutex_);

  has_pending_bar_header_ = true;
  pending_bar_open_time_ = open_time;
  pending_bar_file_ = file;
  pending_bar_line_ = line;
}

void Logger::ClearPendingBarHeader() {
  lock_guard lock(write_mutex_);

  has_pending_bar_header_ = false;
}

void Logger::WriteLine(const LogLevel log_level, const char* data,
                       const size_t len, const bool log_to_console) {
  // 대기 중인 트레이딩 바 헤더를 먼저 기록
  if (has_pending_bar_header_) {
    has_pending_bar_header_ = false;

    // 구분선
    static const string separator = string(kSeparatorLength, '=') + "\n";
    backtesting_log_.Append(separator.data(), separator.size());

    // 진행 시각
    const string& message =
        "진행 시각: " + UtcTimestampToUtcDatetime(pending_bar_open_time_);

    // format_buffer_에는 호출한 로그 줄이 들어 있으므로 별도 버퍼 사용
    string header;
    header.reserve(128);
    AppendFormattedMessage(header, INFO_L, pending_bar_file_, pending_bar_line_,
                           message.data(), message.size());
    backtesting_log_.Append(header.data(), header.size());
  }

  // 백테스팅 로그에는 모든 로그를 기록
  backtesting_log_.Append(data, len);

  // 누적 로그 파일에는 레벨별로 기록
  // (버퍼에 모았다가 기준 크기, 백테스팅 종료, 로거 종료 시 파일에 씀)
  switch (log_level) {
    case INFO_L: {
      // 매매 상세 INFO는 백테스팅 로그에만 기록하고,
      // 콘솔에도 출력하는 실행 단계 INFO만 누적 기록
      if (log_to_console) {
        info_log_.Append(data, len);
      }

      return;
    }

    case BALANCE_L: {
      // 자금 로그는 백테스팅 로그에만 기록
      return;
    }

    case WARN_L: {
      warn_log_.Append(data, len);
      return;
    }

    case ERROR_L: {
      error_log_.Append(data, len);
      return;
    }

    case DEBUG_L: {
      debug_log_.Append(data, len);
      return;
    }
  }
}

void Logger::ConsoleLog(const LogLevel level, const char* message,
                        const size_t len) {
  const string_view text(message, len);

  switch (level) {
    case INFO_L: {
      cout << "\033[38;2;200;200;200m" << text << "\033[0m" << endl;  // White
      return;
    }

    case BALANCE_L:
      [[fallthrough]];
    case DEBUG_L: {
      cout << "\033[90m" << text << "\033[0m" << endl;  // Gray
      return;
    }

    case WARN_L: {
      cout << "\033[33m" << text << "\033[0m" << endl;  // Yellow
      return;
    }

    case ERROR_L: {
      cout << "\033[31m" << text << "\033[0m" << endl;  // Red
    }
  }
}

}  // namespace backtesting::logger
