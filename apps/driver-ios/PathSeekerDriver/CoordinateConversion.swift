import CoreLocation

enum CoordinateConversion {
    static func wgs84ToGCJ02(_ coordinate: CLLocationCoordinate2D) -> CLLocationCoordinate2D {
        let longitude = coordinate.longitude
        let latitude = coordinate.latitude
        guard longitude >= 72.004, longitude <= 137.8347, latitude >= 0.8293, latitude <= 55.8271 else { return coordinate }
        let x = longitude - 105
        let y = latitude - 35
        var dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * sqrt(abs(x))
        dLat += (20 * sin(6 * x * .pi) + 20 * sin(2 * x * .pi)) * 2 / 3
        dLat += (20 * sin(y * .pi) + 40 * sin(y / 3 * .pi)) * 2 / 3
        dLat += (160 * sin(y / 12 * .pi) + 320 * sin(y * .pi / 30)) * 2 / 3
        var dLon = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * sqrt(abs(x))
        dLon += (20 * sin(6 * x * .pi) + 20 * sin(2 * x * .pi)) * 2 / 3
        dLon += (20 * sin(x * .pi) + 40 * sin(x / 3 * .pi)) * 2 / 3
        dLon += (150 * sin(x / 12 * .pi) + 300 * sin(x / 30 * .pi)) * 2 / 3
        let radLat = latitude / 180 * .pi
        let eccentricity = 0.006693421622965943
        let magic = 1 - eccentricity * sin(radLat) * sin(radLat)
        let sqrtMagic = sqrt(magic)
        dLat = dLat * 180 / ((6378245 * (1 - eccentricity)) / (magic * sqrtMagic) * .pi)
        dLon = dLon * 180 / (6378245 / sqrtMagic * cos(radLat) * .pi)
        return CLLocationCoordinate2D(latitude: latitude + dLat, longitude: longitude + dLon)
    }
}
