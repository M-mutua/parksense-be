/*
  ParkSense Kenya sensor node: 3 bays, one HC-SR04 each.

  Serial output, one JSON line per bay, for the Python gateway:
    {"sensor_id":1,"occupied":true}
  Bay 1, 2, 3 map to wsm-a1, wsm-a2, wsm-a3 in backend/gateway/sensors.json.
  Never reorder the bays without changing that file.

  All three bays are reported once per second (the gateway ignores repeats,
  and the regular lines prove the Arduino is alive). A change is sent at once.
  Nothing is sent during the first 3 seconds, so no half settled state leaks out.

  DEBUG_CM 1 prints raw distances instead. Use it only for calibration,
  with the gateway NOT running, because those lines are not valid readings.
*/

#define NUM_BAYS  3
#define BAUD      9600
#define DEBUG_CM  0

const uint8_t TRIG_PIN[NUM_BAYS]  = {2, 4, 6};
const uint8_t ECHO_PIN[NUM_BAYS]  = {3, 5, 7};
const uint8_t GREEN_PIN[NUM_BAYS] = {8, 9, 10};
const uint8_t RED_PIN[NUM_BAYS]   = {11, 12, 13};

const uint8_t  OCC_THRESHOLD_CM  = 15;      // closer than this means occupied
const unsigned long DEBOUNCE_MS      = 1500; // state must hold this long
const unsigned long PING_INTERVAL_MS = 50;   // gap between pings, one bay at a time
const unsigned long REPORT_MS        = 1000; // full report interval
const unsigned long WARMUP_MS        = 3000;
const unsigned long PULSE_TIMEOUT_US = 15000;
const uint8_t NO_ECHO = 255;

bool occupied[NUM_BAYS];
bool candidate[NUM_BAYS];
unsigned long candidateSince[NUM_BAYS];
uint8_t hist[NUM_BAYS][3];
uint8_t histPos[NUM_BAYS];
uint8_t lastCm[NUM_BAYS];
unsigned long lastPing = 0, lastReport = 0;
uint8_t pingBay = 0;

uint8_t readCm(uint8_t i) {
  digitalWrite(TRIG_PIN[i], LOW);  delayMicroseconds(2);
  digitalWrite(TRIG_PIN[i], HIGH); delayMicroseconds(10);
  digitalWrite(TRIG_PIN[i], LOW);
  unsigned long d = pulseIn(ECHO_PIN[i], HIGH, PULSE_TIMEOUT_US);
  if (d == 0) return NO_ECHO;
  unsigned long cm = d / 58UL;
  return cm >= 200 ? NO_ECHO : (uint8_t)cm;
}

uint8_t median3(const uint8_t* v) {
  uint8_t a = v[0], b = v[1], c = v[2], t;
  if (a > b) { t = a; a = b; b = t; }
  if (b > c) { t = b; b = c; c = t; }
  if (a > b) { t = a; a = b; b = t; }
  return b;
}

void updateLeds() {
  for (uint8_t i = 0; i < NUM_BAYS; i++) {
    digitalWrite(RED_PIN[i],   occupied[i] ? HIGH : LOW);
    digitalWrite(GREEN_PIN[i], occupied[i] ? LOW : HIGH);
  }
}

// true if the confirmed state of bay i changed
bool evaluateBay(uint8_t i, unsigned long now) {
  lastCm[i] = median3(hist[i]);
  bool raw = (lastCm[i] < OCC_THRESHOLD_CM);
  if (raw == occupied[i]) { candidate[i] = occupied[i]; return false; }
  if (candidate[i] != raw) { candidate[i] = raw; candidateSince[i] = now; return false; }
  if (now - candidateSince[i] >= DEBOUNCE_MS) { occupied[i] = raw; return true; }
  return false;
}

void sendAll() {
#if DEBUG_CM
  for (uint8_t i = 0; i < NUM_BAYS; i++) {
    Serial.print(F("bay ")); Serial.print(i + 1);
    Serial.print(F(": ")); Serial.print(lastCm[i]);
    Serial.print(F(" cm, ")); Serial.println(occupied[i] ? F("occupied") : F("free"));
  }
#else
  for (uint8_t i = 0; i < NUM_BAYS; i++) {
    Serial.print(F("{\"sensor_id\":")); Serial.print(i + 1);
    Serial.print(F(",\"occupied\":"));
    Serial.print(occupied[i] ? F("true") : F("false"));
    Serial.println('}');
  }
#endif
}

void setup() {
  Serial.begin(BAUD);
  for (uint8_t i = 0; i < NUM_BAYS; i++) {
    pinMode(TRIG_PIN[i], OUTPUT);
    pinMode(ECHO_PIN[i], INPUT);
    pinMode(GREEN_PIN[i], OUTPUT);
    pinMode(RED_PIN[i], OUTPUT);
    for (uint8_t j = 0; j < 3; j++) hist[i][j] = NO_ECHO;
    lastCm[i] = NO_ECHO;
    occupied[i] = false;
    candidate[i] = false;
  }
  for (uint8_t i = 0; i < NUM_BAYS; i++) {   // LED self test
    digitalWrite(GREEN_PIN[i], HIGH);
    digitalWrite(RED_PIN[i], HIGH);
  }
  delay(400);
  updateLeds();
}

void loop() {
  unsigned long now = millis();
  bool changed = false;

  if (now - lastPing >= PING_INTERVAL_MS) {
    lastPing = now;
    uint8_t i = pingBay;
    hist[i][histPos[i]] = readCm(i);
    histPos[i] = (histPos[i] + 1) % 3;
    if (evaluateBay(i, now)) changed = true;
    pingBay = (pingBay + 1) % NUM_BAYS;
  }

  if (changed) updateLeds();

  if (now < WARMUP_MS) return;               // send nothing until settled

  if (changed || now - lastReport >= REPORT_MS) {
    sendAll();
    lastReport = now;
  }
}
