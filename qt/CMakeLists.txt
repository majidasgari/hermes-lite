cmake_minimum_required(VERSION 3.20)
project(hermes_qt LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

find_package(Qt6 REQUIRED COMPONENTS
    Core
    Gui
    GuiPrivate
    Widgets
    Network
    WaylandClient
    WaylandClientPrivate
    WebChannel
    WebEngineCore
    WebEngineWidgets
    PrintSupport
    Multimedia
    Test
)

add_library(hermes_qt STATIC
    hermes_qt.cpp
    hermes_qt.h
)

target_include_directories(hermes_qt PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})

target_link_libraries(hermes_qt PUBLIC
    Qt6::Core
    Qt6::Gui
    Qt6::GuiPrivate
    Qt6::Widgets
    Qt6::Network
    Qt6::WaylandClient
    Qt6::WaylandClientPrivate
    Qt6::WebChannel
    Qt6::WebEngineCore
    Qt6::WebEngineWidgets
    Qt6::PrintSupport
    Qt6::Multimedia
    Qt6::Test
)
