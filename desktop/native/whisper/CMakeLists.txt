# The Windows app's voice input worker (main.cpp) with whisper.cpp built in: static, CPU only, no backend plugins.
# build.sh passes WHISPER_SRC (the pinned v1.9.5 source, unpacked).
cmake_minimum_required(VERSION 3.16)
project(mycel_whisper CXX C)
set(CMAKE_CXX_STANDARD 17)
add_subdirectory(${WHISPER_SRC} whisper EXCLUDE_FROM_ALL)
add_executable(mycel-whisper main.cpp)
target_link_libraries(mycel-whisper PRIVATE whisper)
if (MINGW)
  # one file: no libstdc++/libgcc/winpthread DLLs beside it; stripped
  target_link_options(mycel-whisper PRIVATE -static -static-libgcc -static-libstdc++ -s)
endif()
