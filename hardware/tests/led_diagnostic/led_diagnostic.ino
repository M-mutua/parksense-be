/*
  ParkSense Kenya LED diagnostic.

  The primary sensor sketch drives the LED anodes from Arduino output pins:
    - HIGH turns an LED on.
    - LOW turns an LED off.

  This sketch tests only the six LED pins. It does not use the ultrasonic
  sensor pins and does not emit the sensor JSON protocol.
*/

const uint8_t GREEN_PINS[] = {8, 9, 10};
const uint8_t RED_PINS[]   = {11, 12, 13};

const char* GREEN_NAMES[] = {"Green 1", "Green 2", "Green 3"};
const char* RED_NAMES[]   = {"Red 1", "Red 2", "Red 3"};

const uint8_t GREEN_COUNT = sizeof(GREEN_PINS) / sizeof(GREEN_PINS[0]);
const uint8_t RED_COUNT = sizeof(RED_PINS) / sizeof(RED_PINS[0]);
const unsigned long LED_ON_MS = 1500;
const unsigned long BETWEEN_LEDS_MS = 250;
const unsigned long BETWEEN_CYCLES_MS = 500;

void turnAllOff() {
  for (uint8_t i = 0; i < GREEN_COUNT; i++) {
    digitalWrite(GREEN_PINS[i], LOW);
  }
  for (uint8_t i = 0; i < RED_COUNT; i++) {
    digitalWrite(RED_PINS[i], LOW);
  }
}

void testLed(const char* name, uint8_t pin) {
  // Ensure no other LED remains energized before this individual test.
  turnAllOff();
  Serial.print(F("Testing "));
  Serial.print(name);
  Serial.print(F(" on pin "));
  Serial.println(pin);
  digitalWrite(pin, HIGH);
  delay(LED_ON_MS);
  digitalWrite(pin, LOW);
  delay(BETWEEN_LEDS_MS);
}

void setup() {
  Serial.begin(115200);

  // Configure only the six LED pins and start with every LED off.
  for (uint8_t i = 0; i < GREEN_COUNT; i++) {
    pinMode(GREEN_PINS[i], OUTPUT);
    digitalWrite(GREEN_PINS[i], LOW);
  }
  for (uint8_t i = 0; i < RED_COUNT; i++) {
    pinMode(RED_PINS[i], OUTPUT);
    digitalWrite(RED_PINS[i], LOW);
  }
}

void loop() {
  // Test exactly one LED at a time, with each LED turned off before the next.
  for (uint8_t i = 0; i < GREEN_COUNT; i++) {
    testLed(GREEN_NAMES[i], GREEN_PINS[i]);
  }
  for (uint8_t i = 0; i < RED_COUNT; i++) {
    testLed(RED_NAMES[i], RED_PINS[i]);
  }

  turnAllOff();
  delay(BETWEEN_CYCLES_MS);
}
