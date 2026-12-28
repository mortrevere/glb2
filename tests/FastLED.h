// Capture one frame per show() and its delay for comparison with the JS worker.
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>

struct CRGB {
  uint8_t r, g, b;
  CRGB() : r(0), g(0), b(0) {}
  CRGB(uint32_t color) : r(color >> 16), g(color >> 8), b(color) {}
  CRGB(uint8_t r, uint8_t g, uint8_t b) : r(r), g(g), b(b) {}
};

const int NEOPIXEL = 0;
struct {
  CRGB* leds;
  int count;

  template<int type, int pin>
  void addLeds(CRGB* strip, int n) {
    leds = strip;
    count = n;
  }

  void show() {
    for (int i = 0; i < count; i++) {
      printf("#%02x%02x%02x", leds[i].r, leds[i].g, leds[i].b);
    }
  }
} FastLED;

void fill_solid(CRGB* leds, int count, CRGB color) {
  for (int i = 0; i < count; i++) leds[i] = color;
}

long random(long n) { return floor(n * 0.75); }
void delay(unsigned long ms) { printf(" %lu\n", ms); }
