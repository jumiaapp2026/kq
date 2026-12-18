CREATE TABLE IF NOT EXISTS airports (
    iata_code CHAR(3) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    city VARCHAR(80) NOT NULL,
    country VARCHAR(80) NOT NULL
);

CREATE TABLE IF NOT EXISTS flights (
    id SERIAL PRIMARY KEY,
    flight_number VARCHAR(10) NOT NULL,
    origin CHAR(3) NOT NULL REFERENCES airports(iata_code),
    destination CHAR(3) NOT NULL REFERENCES airports(iata_code),
    depart_time TIMESTAMPTZ NOT NULL,
    arrive_time TIMESTAMPTZ NOT NULL,
    price_usd NUMERIC(10, 2) NOT NULL,
    seats_available INT NOT NULL CHECK (seats_available >= 0)
);

CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    pnr CHAR(6) UNIQUE NOT NULL,
    trip_type VARCHAR(20) NOT NULL, -- 'round-trip' | 'one-way'
    outbound_flight_id INT NOT NULL REFERENCES flights(id),
    return_flight_id INT REFERENCES flights(id),
    passenger_email VARCHAR(150),
    passengers INT NOT NULL DEFAULT 1,
    total_price_usd NUMERIC(10, 2) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO airports (iata_code, name, city, country) VALUES
('NBO', 'Jomo Kenyatta International Airport', 'Nairobi', 'Kenya'),
('MBA', 'Moi International Airport', 'Mombasa', 'Kenya'),
('LHR', 'Heathrow Airport', 'London', 'United Kingdom'),
('DXB', 'Dubai International Airport', 'Dubai', 'UAE')
ON CONFLICT (iata_code) DO NOTHING;
