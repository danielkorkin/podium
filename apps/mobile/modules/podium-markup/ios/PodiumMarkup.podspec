Pod::Spec.new do |s|
  s.name = 'PodiumMarkup'
  s.version = '1.0.0'
  s.summary = 'Saves a drawn-on image as one file'
  s.description = 'Paints the marks of the drawing editor onto a copy of the image, within the upload limit.'
  s.author = 'Podium'
  s.homepage = 'https://github.com/madeinorbit/podium'
  s.platforms = { :ios => '16.4' }
  s.source = { git: '' }
  s.static_framework = true
  s.swift_version = '5.9'

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'ImageIO', 'CoreText', 'UniformTypeIdentifiers'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
