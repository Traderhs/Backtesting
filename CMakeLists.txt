# 전역 설정
cmake_minimum_required(VERSION 3.20)

# vcpkg 툴 체인 설정
if (NOT CMAKE_TOOLCHAIN_FILE)
    # MSVC 환경 초기화 시 VCPKG_ROOT가 Visual Studio 내장 vcpkg 경로로 변경될 수 있으므로 PATH 우선
    find_program(VCPKG_EXECUTABLE NAMES vcpkg PATHS "$ENV{VCPKG_ROOT}")
    if (VCPKG_EXECUTABLE)
        get_filename_component(VCPKG_ROOT "${VCPKG_EXECUTABLE}" DIRECTORY)
        set(CMAKE_TOOLCHAIN_FILE "${VCPKG_ROOT}/scripts/buildsystems/vcpkg.cmake" CACHE FILEPATH "vcpkg toolchain file")
    endif ()
endif ()

project(Backtesting)

# C++ 표준 설정
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# 빌드 타입별 설정
set(CMAKE_CONFIGURATION_TYPES "Debug;Release" CACHE STRING "Build types" FORCE)

# 디버그 빌드 설정 (MSVC)
set(CMAKE_CXX_FLAGS_DEBUG "${CMAKE_CXX_FLAGS_DEBUG} /Od /Zi /W4 /MDd /MP /utf-8")

# 릴리즈 빌드 설정 (MSVC)
# /O2: 속도 최적화, /Oi: 내장 함수 사용, /Ot: 빠른 코드 우선
# /GL: 전체 프로그램 최적화, /arch:AVX2: AVX2 SIMD 명령어
# /fp:strict: 부동소수점 정밀도, /GS-: 버퍼 보안 검사 비활성화
# /Gy: 함수 수준 링킹, /favor:AMD64: x64 최적화
# /MD: 멀티스레드 DLL 런타임
set(CMAKE_CXX_FLAGS_RELEASE "${CMAKE_CXX_FLAGS_RELEASE} /O2 /Oi /Ot /GL /arch:AVX2 /fp:strict /DNDEBUG /GS- /Gy /favor:AMD64 /MD /MP /bigobj /Zc:inline /utf-8")

# /LTCG: 링크 타임 코드 생성, /OPT:REF: 미사용 함수 제거, /OPT:ICF: 동일 함수 병합
# (INCREMENTAL: 바뀐 함수만 코드를 다시 생성하여 다시 빌드할 때 링크 시간 단축)
set(CMAKE_EXE_LINKER_FLAGS_RELEASE "${CMAKE_EXE_LINKER_FLAGS_RELEASE} /LTCG:INCREMENTAL /OPT:REF /OPT:ICF /RELEASE")
set(CMAKE_SHARED_LINKER_FLAGS_RELEASE "${CMAKE_SHARED_LINKER_FLAGS_RELEASE} /LTCG:INCREMENTAL /OPT:REF /OPT:ICF /RELEASE")

# 빌드 결과물 경로 설정
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_DEBUG ${CMAKE_BINARY_DIR}/Debug)
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE ${CMAKE_BINARY_DIR}/Release)

# 패키지 임포트
find_package(Arrow CONFIG REQUIRED)
find_package(CURL CONFIG REQUIRED)
find_package(nlohmann_json CONFIG REQUIRED)
find_package(Parquet CONFIG REQUIRED)
find_package(OpenSSL CONFIG REQUIRED)
find_package(ZLIB REQUIRED)

# ======================================================================================================================
# 절대 경로 변수
set(PRIVATE_STRATEGY_INCLUDES "D:/Dev/Backtesting-Strategies/Includes")
set(PRIVATE_STRATEGY_SOURCES "D:/Dev/Backtesting-Strategies/Sources")

# Backtesting 설정
file(GLOB HEADERS   # 해당 경로에서 hpp 파일들을 GLOB (엔진, 전략, 지표 헤더 파일들)
        "Includes/**/*.hpp")
file(GLOB SOURCES  # 해당 경로에서 cpp 파일들을 GLOB (엔진, 전략, 지표 소스 파일들)
        "Sources/Cores/**/*.cpp")

# 실행 파일 용 Main.cpp 제외
list(FILTER SOURCES EXCLUDE REGEX "Main.cpp$")

add_library(BacktestingCore SHARED ${SOURCES})

target_compile_definitions(BacktestingCore PRIVATE BACKTESTING_EXPORTS)

# 미리 컴파일된 헤더: 모든 소스가 공통으로 쓰는 무거운 표준 라이브러리와 JSON 헤더를
# 한 번만 파싱하여 소스마다 반복되는 헤더 파싱 시간을 줄임
target_precompile_headers(BacktestingCore PRIVATE
        <algorithm> <any> <array> <atomic> <chrono> <cmath> <cstdint> <execution>
        <filesystem> <format> <fstream> <functional> <future> <iostream> <locale>
        <map> <memory> <mutex> <numeric> <optional> <ranges> <regex> <set>
        <sstream> <string> <thread> <unordered_map> <unordered_set> <utility>
        <vector> <nlohmann/json.hpp>)

target_include_directories(BacktestingCore PRIVATE # Backtesting 타겟에 포함 디렉터리 경로 추가
        ${CMAKE_SOURCE_DIR}/Includes
        "${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}/include")

target_link_directories(BacktestingCore PRIVATE
        "${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}/lib")

target_link_libraries(BacktestingCore PRIVATE # Backtesting 타겟에 외부 라이브러리 링크
        arrow_shared
        CURL::libcurl
        nlohmann_json::nlohmann_json
        parquet_shared
        OpenSSL::SSL
        OpenSSL::Crypto
        ZLIB::ZLIB)

# 실행 파일 생성
add_executable(Backtesting "Sources/Cores/Engines/Main.cpp")

target_include_directories(Backtesting PRIVATE
        ${CMAKE_SOURCE_DIR}/Includes
        "${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}/include")

target_link_libraries(Backtesting PRIVATE
        BacktestingCore)

# 전략 및 지표 코드 분석용 타겟 (백테스팅에는 BackBoard가 전략마다 빌드한 DLL을 사용)
file(GLOB STRATEGY_SOURCES
        "${PRIVATE_STRATEGY_SOURCES}/Strategies/*.cpp"
        "${PRIVATE_STRATEGY_SOURCES}/Indicators/*.cpp")
if (STRATEGY_SOURCES)
    add_library(Strategies OBJECT EXCLUDE_FROM_ALL ${STRATEGY_SOURCES})

    target_compile_definitions(Strategies PRIVATE STRATEGY_BUILD INDICATOR_BUILD)

    target_include_directories(Strategies PRIVATE
            ${CMAKE_SOURCE_DIR}/Includes
            ${PRIVATE_STRATEGY_INCLUDES})

    target_link_libraries(Strategies PRIVATE
            nlohmann_json::nlohmann_json)
endif ()

# 프로파일링을 위한 컴파일 옵션
#target_compile_options(Backtesting PRIVATE
#        /Zi          # 디버그 정보 생성
#        /DEBUG:FULL  # 전체 디버그 정보
#)

# 프로파일링을 위한 링커 옵션
#target_link_options(Backtesting PRIVATE
#        /PROFILE     # 프로파일링 활성화
#        /DEBUG:FULL  # 전체 디버그 정보
#)

# 개발용: Backtesting 및 BacktestingCore의 바이너리와 런타임 의존성을 복사
add_custom_command(TARGET BacktestingCore POST_BUILD
        COMMAND ${CMAKE_COMMAND}
                "-DRUNTIME_DIR=$<TARGET_FILE_DIR:BacktestingCore>"
                "-DIMPORT_LIBRARY=$<TARGET_LINKER_FILE:BacktestingCore>"
                -P "${CMAKE_CURRENT_SOURCE_DIR}/Scripts/CopyRuntimeFiles.cmake"
        VERBATIM
)

# Backtesting 링크 및 런타임 의존성 배치 완료 후 복사
add_custom_command(TARGET Backtesting POST_BUILD
        COMMAND ${CMAKE_COMMAND}
                "-DRUNTIME_DIR=$<TARGET_FILE_DIR:Backtesting>"
                "-DIMPORT_LIBRARY=$<TARGET_LINKER_FILE:BacktestingCore>"
                "-DEXECUTABLE_FILE=$<TARGET_FILE:Backtesting>"
                -P "${CMAKE_CURRENT_SOURCE_DIR}/Scripts/CopyRuntimeFiles.cmake"
        VERBATIM
)
