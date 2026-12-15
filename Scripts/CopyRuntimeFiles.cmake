# 빌드 완료 시점에 현재 빌드 타입의 런타임 파일을 수집 (.iobj, .ipdb 제외)
file(GLOB RUNTIME_FILES LIST_DIRECTORIES false
        "${RUNTIME_DIR}/*.dll"
        "${RUNTIME_DIR}/*.lib"
        "${RUNTIME_DIR}/*.pdb")

list(APPEND RUNTIME_FILES "${IMPORT_LIBRARY}")
if (DEFINED EXECUTABLE_FILE)
    list(APPEND RUNTIME_FILES "${EXECUTABLE_FILE}")
endif ()
list(REMOVE_DUPLICATES RUNTIME_FILES)

set(SOURCE_DIR "${CMAKE_CURRENT_LIST_DIR}/..")
foreach (_destination IN ITEMS
        "${SOURCE_DIR}/BackBoard/Cores"
        "${SOURCE_DIR}/Sources/Clients/Bundles/Cores")
    file(MAKE_DIRECTORY "${_destination}")
    execute_process(COMMAND "${CMAKE_COMMAND}" -E copy_if_different ${RUNTIME_FILES} "${_destination}"
            COMMAND_ERROR_IS_FATAL ANY)
endforeach ()
