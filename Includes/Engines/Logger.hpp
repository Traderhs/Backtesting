#pragma once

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
#include <atomic>
#include <chrono>
#include <cstdint>
#include <fstream>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

// 내부 헤더
#include "Engines/Export.hpp"

// 전방 선언
namespace backtesting::analyzer {
class Analyzer;
}

namespace backtesting::main {
class Backtesting;
}

// 네임 스페이스
using namespace std;

namespace backtesting {
using namespace analyzer;
using namespace main;
}  // namespace backtesting

namespace backtesting::logger {

#pragma warning(disable : 4324)

/// 로그 레벨을 지정하는 열거형 클래스
enum class LogLevel { DEBUG_L, INFO_L, WARN_L, ERROR_L, BALANCE_L };
using enum LogLevel;

/**
 * 로그 파일 하나의 쓰기 버퍼.
 *
 * 로그를 호출한 스레드에서 메모리 버퍼에 모은 뒤 일정 크기마다 파일에 일괄 작성
 * 별도 쓰기 스레드가 없으므로 대기 중 CPU를 쓰지 않고,
 * 쓰기 순서가 항상 호출 순서와 동일
 */
class LogSink {
 public:
  /// 파일을 열고 버퍼를 비우는 함수
  void Open(const string& path, ios::openmode mode);

  /// 버퍼를 파일에 쓰고 파일을 닫는 함수
  void Close();

  /// 데이터를 버퍼에 추가하는 함수.
  /// 버퍼가 기준 크기를 넘으면 파일에 작성
  void Append(const char* data, size_t len);

  /// 버퍼를 파일에 쓰는 함수
  void Flush();

 private:
  ofstream stream_;
  string buffer_;
};

/**
 * 시스템 로깅을 담당하는 클래스
 * 싱글톤 패턴을 사용하여 전역 로깅을 관리
 *
 * 기록 대상
 * - backtesting.log: 모든 로그 (백테스팅 결과 폴더로 이동됨)
 * - Logs/info.log: 콘솔에도 출력하는 INFO 로그 (실행 단계 기록)
 * - Logs/warn.log, error.log, debug.log: 해당 레벨의 모든 로그
 *
 * 매매 상세 INFO와 BALANCE 로그는 실행마다 backtesting.log에 이미 남으므로,
 * 누적되는 Logs/info.log에는 중복 기록하지 않음
 */
class BACKTESTING_API Logger final {
  // FlushAllBuffers, backtesting_log_ 접근용
  friend class Analyzer;
  friend class Backtesting;

 public:
  // 싱글톤 특성 유지
  Logger(const Logger&) = delete;             // 복사 생성자 삭제
  Logger& operator=(const Logger&) = delete;  // 대입 연산자 삭제

  /**
   * 로그 파일이 저장될 폴더를 설정하는 함수
   * @param log_directory 로그 파일들이 저장될 디렉터리 경로
   */
  static void SetLogDirectory(const string& log_directory);

  /**
   * Logger의 싱글톤 인스턴스를 반환하는 함수
   * 로그 수준에 따라 서로 다른 파일에 로그를 관리
   * @param debug_log_name 디버그 수준 로그를 저장할 파일 이름
   * @param info_log_name 정보 수준 로그를 저장할 파일 이름
   * @param warn_log_name 경고 수준 로그를 저장할 파일 이름
   * @param error_log_name 오류 수준 로그를 저장할 파일 이름
   * @param backtesting_log_name 각 백테스팅 폴더에 로그를 저장할 파일 이름
   * @return 싱글톤 Logger 인스턴스에 대한 참조
   */
  static shared_ptr<Logger>& GetLogger(
      const string& debug_log_name = "debug.log",
      const string& info_log_name = "info.log",
      const string& warn_log_name = "warn.log",
      const string& error_log_name = "error.log",
      const string& backtesting_log_name = "backtesting.log");

  /**
   * 지정된 로그 레벨과 파일 및 라인 정보를 사용하여 메시지를 기록하는 함수
   * @param log_level 로그 메시지의 레벨
   * @param message 기록할 로그 메시지
   * @param file 로그가 생성된 파일의 이름. __FILE__로 지정
   * @param line 로그 명령문이 발생한 파일의 라인 번호. __LINE__으로 지정
   * @param log_to_console 콘솔에 로그를 출력할지 결정하는 플래그
   */
  void Log(const LogLevel& log_level, const string& message, const char* file,
           int line, bool log_to_console = false);

  /**
   * 포맷 없이 로그를 기록하는 함수
   * @param log_level 로그 메시지의 레벨
   * @param message 기록할 로그 메시지
   * @param log_to_console 콘솔에 로그를 출력할지 결정하는 플래그
   */
  void LogNoFormat(const LogLevel& log_level, const string& message,
                   bool log_to_console = false);

  /**
   * 트레이딩 바 헤더(구분선 + 진행 시각)를 대기시키는 함수.
   *
   * 헤더는 같은 바에서 다음 로그가 기록될 때 그 로그 앞에 한 번 기록
   * 로그가 없는 바의 헤더는 기록되지 않고, 다음 바의 헤더로 대체
   *
   * @param open_time 진행 중인 트레이딩 바의 Open Time
   * @param file 헤더 로그의 파일 이름. __FILE__로 지정
   * @param line 헤더 로그의 라인 번호. __LINE__으로 지정
   */
  void SetPendingBarHeader(int64_t open_time, const char* file, int line);

  /// 대기 중인 트레이딩 바 헤더를 기록하지 않고 버리는 함수
  void ClearPendingBarHeader();

  /**
   * 로거 소멸자 - 버퍼를 기록하고 파일을 닫음
   */
  ~Logger();

 private:
  /**
   * 싱글톤 인스턴스를 생성하는 private 생성자
   * @param debug_log_name 디버그 로그 파일명
   * @param info_log_name 정보 로그 파일명
   * @param warn_log_name 경고 로그 파일명
   * @param error_log_name 오류 로그 파일명
   * @param backtesting_log_name 백테스팅 로그 파일명
   */
  Logger(const string& debug_log_name, const string& info_log_name,
         const string& warn_log_name, const string& error_log_name,
         const string& backtesting_log_name);

  /**
   * 싱글톤 인스턴스 안전한 삭제를 위한 Deleter 클래스
   */
  class Deleter {
   public:
    void operator()(Logger* p) const;
  };

  // 싱글톤 관리 멤버
  static mutex mutex_;
  static shared_ptr<Logger> instance_;
  static string log_directory_;  // 로그 파일이 저장되는 경로

  // 백테스팅 로그 경로
  string backtesting_log_temp_path_;

  // 백테스팅 로그가 현재 실행에서 생성된 것인지 추적
  bool backtesting_log_created_in_current_session_;

  // 로그 파일
  LogSink debug_log_;
  LogSink info_log_;
  LogSink warn_log_;
  LogSink error_log_;
  LogSink backtesting_log_;

  // 쓰기 직렬화 (여러 스레드에서 로그를 호출해도 줄 단위로 보존)
  mutex write_mutex_;

  // 메시지 포맷 버퍼 (write_mutex_ 안에서만 사용)
  string format_buffer_;

  // 대기 중인 트레이딩 바 헤더
  bool has_pending_bar_header_;
  int64_t pending_bar_open_time_;
  const char* pending_bar_file_;
  int pending_bar_line_;

  /// Logger의 리소스를 안전하게 해제하는 함수
  void Shutdown();

  /**
   * Logger의 싱글톤 인스턴스를 초기화하는 함수
   *
   * @param debug_log_name 디버그 수준 로그를 저장할 파일 이름
   * @param info_log_name 정보 수준 로그를 저장할 파일 이름
   * @param warn_log_name 경고 수준 로그를 저장할 파일 이름
   * @param error_log_name 오류 수준 로그를 저장할 파일 이름
   * @param backtesting_log_name 각 백테스팅 폴더에 로그를 저장할 파일 이름
   */
  static void ResetLogger(
      const string& debug_log_name = "debug.log",
      const string& info_log_name = "info.log",
      const string& warn_log_name = "warn.log",
      const string& error_log_name = "error.log",
      const string& backtesting_log_name = "backtesting.log");

  /// 모든 로그 파일의 버퍼를 파일에 쓰는 함수
  void FlushAllBuffers();

  /// 포맷된 한 줄(개행 포함)을 레벨에 맞는 파일들에 쓰는 함수.
  /// write_mutex_를 잡은 상태에서 호출해야 함
  void WriteLine(LogLevel log_level, const char* data, size_t len,
                 bool log_to_console);

  /**
   * "[TIME] [LEVEL] [filename:line] | message\n" 형식으로 메시지를 포맷하여
   * 버퍼 끝에 추가하는 함수
   */
  static void AppendFormattedMessage(string& buffer, LogLevel level,
                                     const char* file, int line,
                                     const char* message, size_t message_len);

  /**
   * 로그 레벨을 문자열로 변환하는 함수
   * @param level 로그 레벨
   * @return 레벨 문자열
   */
  static const char* GetLevelString(LogLevel level);

  /**
   * 파일 경로에서 파일명만 추출하는 함수
   * @param filepath 전체 파일 경로
   * @return 파일명
   */
  static const char* ExtractFilename(const char* filepath);

  /**
   * 콘솔에 로그 메시지를 출력하는 함수
   * @param level 로그 레벨
   * @param message 출력될 로그 메시지
   * @param len 메시지 길이 (개행 제외)
   */
  static void ConsoleLog(LogLevel level, const char* message, size_t len);
};

}  // namespace backtesting::logger
